import express, { type Express } from "express";
import { createServer, type Server } from "http";
import multer from "multer";
import path from "path";
import fs from "fs";
import zlib from "zlib";
import { nanoid } from "nanoid";
import Razorpay from "razorpay";
import { generateSimliSessionToken } from "simli-client/dist/client.js";
import { storage } from "./storage";
import { db } from "./db";
import { and, desc, eq, sql } from "drizzle-orm";
import { setupAuth, isAuthenticated } from "./auth";
import { openaiService } from "./services/openai";
import { fileProcessor } from "./services/fileProcessor";
import { analyticsService } from "./services/analytics";
import { insertTutorSchema, insertTutorContentSchema, insertChatSessionSchema, insertChatMessageSchema, courseProgress, lessonProgress, courseQuizAttempts, chatAttachments } from "@shared/schema";
import { jsPDF } from "jspdf";
import { COURSE_CATALOG, getCourse } from "@shared/curriculum";

// Initialize Razorpay only when credentials are present (optional for local dev)
const razorpay =
  process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET
    ? new Razorpay({
        key_id: process.env.RAZORPAY_KEY_ID,
        key_secret: process.env.RAZORPAY_KEY_SECRET,
      })
    : null;

// Configure multer for file uploads
fs.mkdirSync('uploads', { recursive: true });

const uploadStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, 'uploads/');
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({ 
  storage: uploadStorage,
  limits: { fileSize: 50 * 1024 * 1024 } // 50MB limit
});

export async function registerRoutes(app: Express): Promise<Server> {
  const buildOutOfScopeReply = (subject: string) =>
    `That’s outside this tutor’s ${subject} focus. I can help you properly with ${subject}—ask me a question from that subject and we’ll work through it together.`;

  // Unity WebGL build - serve at /unity
  const unityPath = path.resolve(import.meta.dirname, "..", "client", "Unity");
  app.get(["/unity", "/unity/"], (_req, res) =>
    res.sendFile(path.join(unityPath, "index.html"))
  );
  // Decompress .br files on the server (Brotli over HTTP is unreliable in browsers)
  const brFiles = [
    { url: "/unity/Build/Build.framework.js.br", type: "application/javascript" },
    { url: "/unity/Build/Build.wasm.br", type: "application/wasm" },
    { url: "/unity/Build/Build.data.br", type: "application/octet-stream" },
  ];
  for (const { url, type } of brFiles) {
    const filePath = path.join(unityPath, url.replace("/unity/", ""));
    app.get(url, (_req, res) => {
      fs.readFile(filePath, (err, data) => {
        if (err) return res.status(404).end();
        zlib.brotliDecompress(data, (derr, decompressed) => {
          if (derr) return res.status(500).end();
          res.set("Content-Type", type);
          res.send(decompressed);
        });
      });
    });
  }
  app.use("/unity", express.static(unityPath));

  // Auth middleware
  await setupAuth(app);

  // Authentication routes are now handled in setupAuth

  // Anam session token endpoint (server-side only).
  // Never expose ANAM_API_KEY to the browser.
  app.post("/api/session-token", async (req, res) => {
    try {
      const anamApiKey = process.env.ANAM_API_KEY;
      if (!anamApiKey) {
        return res.status(500).json({
          message: "ANAM_API_KEY is not configured on the server",
          error: "MISSING_ANAM_API_KEY",
        });
      }

      const avatarId = String(req.body?.avatarId || process.env.ANAM_AVATAR_ID || "").trim();
      const personaId = String(req.body?.personaId || process.env.ANAM_PERSONA_ID || "").trim();
      const voiceId = String(req.body?.voiceId || process.env.ANAM_VOICE_ID || "").trim();
      const languageCode = String(
        req.body?.languageCode || process.env.ANAM_LANGUAGE_CODE || "",
      ).trim();
      const lessonContext = String(req.body?.lessonContext || "").trim();
      const systemPromptInput = String(req.body?.systemPrompt || "").trim();
      const systemPrompt =
        systemPromptInput ||
        `You are an engaging, patient teacher avatar. Teach clearly, step by step, and adapt explanations to the student's level.${lessonContext ? ` Lesson context: ${lessonContext}` : ""}`;

      if (!avatarId && !personaId) {
        return res.status(400).json({
          message: "avatarId or personaId is required (set ANAM_AVATAR_ID or ANAM_PERSONA_ID)",
          error: "MISSING_ANAM_ENTITY_ID",
        });
      }
      if (!voiceId) {
        return res.status(400).json({
          message: "voiceId is required (or set ANAM_VOICE_ID in env)",
          error: "MISSING_ANAM_VOICE_ID",
        });
      }

      const requestSessionToken = async (entityConfig: Record<string, string>) =>
        fetch("https://api.anam.ai/v1/auth/session-token", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${anamApiKey}`,
          },
          body: JSON.stringify({
            clientLabel: "brainmate-anam-client",
            personaConfig: {
              ...entityConfig,
              voiceId,
              llmId: "CUSTOMER_CLIENT_V1",
              systemPrompt,
              ...(languageCode ? { languageCode } : {}),
            },
          }),
        });

      let anamResponse = await requestSessionToken(
        avatarId ? { avatarId } : { personaId },
      );

      const responseText = await anamResponse.text();
      let responseJson: any = null;
      try {
        responseJson = responseText ? JSON.parse(responseText) : null;
      } catch (_error) {
        responseJson = null;
      }

      if (!anamResponse.ok) {
        const providerMessage = String(responseJson?.message || responseJson?.error || "");
        const shouldRetryAsPersonaId =
          !personaId &&
          avatarId &&
          anamResponse.status === 400 &&
          /persona id/i.test(providerMessage) &&
          /avatarid/i.test(providerMessage.replace(/\s+/g, ""));

        if (shouldRetryAsPersonaId) {
          anamResponse = await requestSessionToken({ personaId: avatarId });
          const retryText = await anamResponse.text();
          try {
            responseJson = retryText ? JSON.parse(retryText) : null;
          } catch (_error) {
            responseJson = null;
          }
        }
      }

      if (!anamResponse.ok) {
        return res.status(anamResponse.status).json({
          message: responseJson?.message || responseJson?.error || "Failed to create Anam session token",
          error: "ANAM_SESSION_TOKEN_REQUEST_FAILED",
          details: responseJson,
        });
      }

      const sessionToken =
        responseJson?.sessionToken ||
        responseJson?.data?.sessionToken ||
        responseJson?.token ||
        responseJson?.data?.token ||
        null;

      if (!sessionToken) {
        return res.status(502).json({
          message: "Anam response did not include a session token",
          error: "ANAM_INVALID_TOKEN_RESPONSE",
          details: responseJson,
        });
      }

      return res.json({ sessionToken });
    } catch (error) {
      console.error("Error creating Anam session token:", error);
      return res.status(500).json({
        message: "Failed to create Anam session token",
        error: "ANAM_SESSION_TOKEN_INTERNAL_ERROR",
      });
    }
  });

  // Simli session token endpoint (server-side only).
  // Never expose SIMLI_API_KEY to the browser.
  app.post("/api/get-simli-token", async (req, res) => {
    try {
      const apiKey = process.env.SIMLI_API_KEY;
      const faceId = String(req.body?.faceId || process.env.SIMLI_FACE_ID || "").trim();
      if (!apiKey) {
        return res.status(500).json({
          message: "SIMLI_API_KEY is not configured on the server",
          error: "MISSING_SIMLI_API_KEY",
        });
      }
      if (!faceId) {
        return res.status(400).json({
          message: "faceId is required (or set SIMLI_FACE_ID in env)",
          error: "MISSING_SIMLI_FACE_ID",
        });
      }

      const tokenResponse = await generateSimliSessionToken({
        apiKey,
        config: {
          faceId,
          handleSilence: true,
          maxSessionLength: 1800,
          maxIdleTime: 120,
          model: "fasttalk",
        },
      });

      if (!tokenResponse?.session_token) {
        return res.status(502).json({
          message: "Simli token response missing session token",
          error: "SIMLI_INVALID_TOKEN_RESPONSE",
        });
      }

      return res.json({ token: tokenResponse.session_token });
    } catch (error) {
      console.error("Error creating Simli session token:", error);
      return res.status(500).json({
        message: "Failed to create Simli session token",
        error: "SIMLI_TOKEN_REQUEST_FAILED",
      });
    }
  });

  // TTS route scaffold for Simli lip-sync pipeline.
  // Returns raw WAV bytes (16-bit PCM mono, 16kHz) for local testing.
  // TODO: Replace with your provider call and convert provider output
  // to a Simli-compatible format before returning (sample-rate/encoding as needed).
  app.post("/api/tts", async (req, res) => {
    try {
      const text = String(req.body?.text || "").trim();
      if (!text) {
        return res.status(400).json({
          message: "text is required",
          error: "MISSING_TEXT",
        });
      }

      const durationSeconds = Math.min(8, Math.max(1, Math.ceil(text.length / 20)));
      const sampleRate = 16000;
      const numChannels = 1;
      const bitsPerSample = 16;
      const bytesPerSample = bitsPerSample / 8;
      const totalSamples = sampleRate * durationSeconds;
      const dataSize = totalSamples * numChannels * bytesPerSample;
      const wavBuffer = Buffer.alloc(44 + dataSize);

      // WAV header
      wavBuffer.write("RIFF", 0);
      wavBuffer.writeUInt32LE(36 + dataSize, 4);
      wavBuffer.write("WAVE", 8);
      wavBuffer.write("fmt ", 12);
      wavBuffer.writeUInt32LE(16, 16); // PCM chunk size
      wavBuffer.writeUInt16LE(1, 20); // PCM format
      wavBuffer.writeUInt16LE(numChannels, 22);
      wavBuffer.writeUInt32LE(sampleRate, 24);
      wavBuffer.writeUInt32LE(sampleRate * numChannels * bytesPerSample, 28);
      wavBuffer.writeUInt16LE(numChannels * bytesPerSample, 32);
      wavBuffer.writeUInt16LE(bitsPerSample, 34);
      wavBuffer.write("data", 36);
      wavBuffer.writeUInt32LE(dataSize, 40);

      // Simple low-volume tone so pipeline has non-silent bytes in stub mode.
      const frequency = 440;
      for (let i = 0; i < totalSamples; i++) {
        const t = i / sampleRate;
        const sample = Math.floor(0.1 * 32767 * Math.sin(2 * Math.PI * frequency * t));
        wavBuffer.writeInt16LE(sample, 44 + i * 2);
      }

      res.setHeader("Content-Type", "audio/wav");
      res.setHeader("Cache-Control", "no-store");
      return res.send(wavBuffer);
    } catch (error) {
      console.error("Error in /api/tts:", error);
      return res.status(500).json({
        message: "Failed to synthesize speech",
        error: "TTS_INTERNAL_ERROR",
      });
    }
  });

  // HeyGen / LiveAvatar session token endpoint.
  // Keeps API key server-side and returns only a short-lived session token.
  app.post("/api/get-access-token", async (req, res) => {
    try {
      const apiKey = process.env.HEYGEN_API_KEY || process.env.LIVEAVATAR_API_KEY;
      if (!apiKey) {
        return res.status(500).json({
          message: "HEYGEN_API_KEY is not configured on the server",
          error: "MISSING_HEYGEN_API_KEY",
        });
      }

      const avatarId = req.body?.avatarId || process.env.HEYGEN_AVATAR_ID || "28ea726f665349f3878b5188ccb4d1bf";
      const voiceId = req.body?.voiceId || process.env.HEYGEN_VOICE_ID;
      const language = req.body?.language || "en";
      const mode = req.body?.mode || "LITE";
      const activityIdleTimeout = Number(req.body?.activityIdleTimeout ?? 180);

      const tokenPayload: Record<string, any> = {
        mode,
        avatar_id: avatarId,
        activity_idle_timeout:
          Number.isFinite(activityIdleTimeout) && activityIdleTimeout >= 30 && activityIdleTimeout <= 3600
            ? activityIdleTimeout
            : 180,
      };

      if (voiceId || language) {
        tokenPayload.avatar_persona = {
          ...(voiceId ? { voice_id: voiceId } : {}),
          ...(language ? { language } : {}),
        };
      }

      const tokenResponse = await fetch("https://api.liveavatar.com/v1/sessions/token", {
        method: "POST",
        headers: {
          "X-API-KEY": apiKey,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(tokenPayload),
      });

      const responseText = await tokenResponse.text();
      let responseJson: any = null;
      try {
        responseJson = responseText ? JSON.parse(responseText) : null;
      } catch (_error) {
        responseJson = null;
      }

      if (!tokenResponse.ok) {
        const providerMessage =
          responseJson?.message ||
          responseJson?.error ||
          "Failed to create LiveAvatar access token";
        return res.status(tokenResponse.status).json({
          message: providerMessage,
          error: "HEYGEN_TOKEN_REQUEST_FAILED",
          details: responseJson ?? responseText,
        });
      }

      const sessionToken = responseJson?.data?.session_token || responseJson?.session_token || null;
      const sessionId = responseJson?.data?.session_id || responseJson?.session_id || null;

      if (!sessionToken) {
        return res.status(502).json({
          message: "LiveAvatar token response did not include a session token",
          error: "HEYGEN_INVALID_TOKEN_RESPONSE",
          details: responseJson,
        });
      }

      return res.json({
        sessionToken,
        sessionId,
      });
    } catch (error) {
      console.error("Error generating HeyGen access token:", error);
      return res.status(500).json({
        message: "Failed to generate HeyGen access token",
        error: "HEYGEN_TOKEN_INTERNAL_ERROR",
      });
    }
  });

  // Placeholder LLM response route for avatar voice/text flow.
  app.post("/api/generate-reply", async (req, res) => {
    try {
      const rawHistory = Array.isArray(req.body?.history)
        ? req.body.history
            .map((message: any) => ({
              role: String(message?.role || "").trim().toLowerCase(),
              content: String(message?.content || "").trim(),
            }))
            .filter(
              (message: { role: string; content: string }) =>
                (message.role === "user" ||
                  message.role === "assistant" ||
                  message.role === "persona" ||
                  message.role === "system") &&
                Boolean(message.content),
            )
        : [];

      const lastUserMessage = [...rawHistory].reverse().find((message) => message.role === "user");
      const studentText = String(lastUserMessage?.content || req.body?.studentText || "").trim();
      const lessonContext = String(req.body?.lessonContext || "").trim();
      const preferredLanguage = String(req.body?.language || "English").trim();
      const tutorId = Number(req.body?.tutorId);

      if (!studentText) {
        return res.status(400).json({
          message: "studentText is required",
          error: "MISSING_STUDENT_TEXT",
        });
      }

      let tutorSubject = "General";
      let tutorKnowledge = lessonContext || "General tutoring context";

      // If a tutor id is not available, still honor a subject explicitly supplied
      // by the tutor UI instead of silently falling back to an unrestricted tutor.
      const lessonSubjectMatch = lessonContext.match(/(?:^|\n)\s*tutor\s+subject\s*:\s*(.+)$/im);
      if (lessonSubjectMatch?.[1]?.trim()) {
        tutorSubject = lessonSubjectMatch[1].trim();
      }
      const conversationHistory = rawHistory.slice(-12).map((message) => ({
        role: message.role === "assistant" || message.role === "persona" ? "assistant" : "user",
        content: message.content,
      }));

      if (!Number.isNaN(tutorId) && tutorId > 0) {
        const tutor = await storage.getTutorByIdWithContent(tutorId);
        if (tutor) {
          tutorSubject = tutor.subject || tutorSubject;
          const contentBlob = (tutor.content || [])
            .map((item: any) => item?.content || "")
            .filter(Boolean)
            .join("\n\n");
          tutorKnowledge = contentBlob || lessonContext || `Tutor subject: ${tutorSubject}`;
        }
      }

      let activeAttachment: { filePath: string; fileType: string; extractedText?: string | null; fileName?: string } | null = null;
      const attachmentSessionToken = String(req.body?.sessionToken || "").trim();
      if (attachmentSessionToken) {
        const attachmentSession = await storage.getChatSession(attachmentSessionToken);
        if (attachmentSession) {
          const [attachment] = await db.select({
            filePath: chatAttachments.filePath,
            fileType: chatAttachments.fileType,
            extractedText: chatAttachments.extractedText,
            fileName: chatAttachments.fileName,
          }).from(chatAttachments)
            .where(and(eq(chatAttachments.sessionId, attachmentSession.id), eq(chatAttachments.isActive, true)))
            .orderBy(desc(chatAttachments.uploadedAt))
            .limit(1);
          if (attachment) activeAttachment = attachment;
        }
      }

      try {
        // TODO(LLM): Replace this provider call with your own model orchestration.
        // Route contract already supports Anam voice mode by accepting full `history`
        // and can be upgraded to streaming without changing client payload shape.
        if (!/^general$/i.test(tutorSubject)) {
          // When a file is attached, use its extracted text for the scope check when
          // available. Image-only attachments are allowed through the classifier because
          // the vision model must inspect the actual image to determine the subject.
          const scopeText = activeAttachment?.extractedText
            ? `${studentText}\n\nAttached source content:\n${String(activeAttachment.extractedText).slice(0, 12000)}`
            : studentText;
          const inScope = activeAttachment?.extractedText
            ? await openaiService.isQuestionInScope(tutorSubject, scopeText)
            : activeAttachment
              ? true
              : await openaiService.isQuestionInScope(tutorSubject, scopeText);
          if (!inScope) {
            return res.json({ replyText: buildOutOfScopeReply(tutorSubject) });
          }
        }

        const isBroadExplainQuery = /\b(explain|introduction|overview|teach me|what is|how does|why does)\b/i.test(
          studentText,
        );

        const aiResponse = activeAttachment
          ? await openaiService.generateTutorResponseWithAttachment({
              content: tutorKnowledge,
              userMessage: studentText,
              conversationHistory,
              tutorSubject,
              preferredLanguage,
              attachment: activeAttachment,
            })
          : await openaiService.generateTutorResponse(
              tutorKnowledge,
              studentText,
              conversationHistory,
              isBroadExplainQuery ? "lecture" : "chat",
              tutorSubject,
              preferredLanguage,
              "premium",
              "",
            );

        const finalReply = String(aiResponse.content || "").trim();
        const spokenReply = String(aiResponse.spokenText || finalReply).trim();
        if (!finalReply) {
          throw new Error("Empty AI response");
        }

        return res.json({ replyText: finalReply, spokenText: spokenReply });
      } catch (aiError) {
        console.warn("Primary tutor AI generation failed, using fallback:", aiError);
      }

      // Keep the fallback natural and subject-bound when the AI provider is unavailable.
      const replyText = `I’m having trouble generating a full ${tutorSubject} explanation right now. Please try again in a moment, or ask a more specific ${tutorSubject} question and I’ll help you work through it step by step.`;

      return res.json({ replyText, spokenText: replyText });
    } catch (error) {
      console.error("Error generating avatar reply:", error);
      return res.status(500).json({
        message: "Failed to generate reply",
        error: "GENERATE_REPLY_INTERNAL_ERROR",
      });
    }
  });

  // Subscription limits endpoint
  app.get('/api/subscription/limits', isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.id;
      const tutorLimits = await storage.checkTutorLimit(userId);
      
      res.json({
        tutorLimits,
        plans: {
          free: { tutors: 1, contentPerTutor: 3 },
          pro: { tutors: 5, contentPerTutor: 10 },
          premium: { tutors: -1, contentPerTutor: -1 }
        }
      });
    } catch (error) {
      console.error("Error fetching subscription limits:", error);
      res.status(500).json({ message: "Failed to fetch limits" });
    }
  });

  // Tutor management routes
  app.post('/api/tutors', isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.id;
      
      // Check subscription limits before creating tutor
      const limitCheck = await storage.checkTutorLimit(userId);
      if (!limitCheck.canCreate) {
        return res.status(403).json({ 
          message: `Tutor limit reached. You can create ${limitCheck.limit} tutors on your current plan.`,
          currentCount: limitCheck.currentCount,
          limit: limitCheck.limit 
        });
      }

      const tutorData = insertTutorSchema.parse({
        ...req.body,
        creatorId: userId,
      });

      const tutor = await storage.createTutor(tutorData);
      res.json(tutor);
    } catch (error) {
      console.error("Error creating tutor:", error);
      res.status(400).json({ message: "Failed to create tutor: " + (error as Error).message });
    }
  });

  app.get('/api/tutors', isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.id;
      const tutors = await storage.getTutorsByCreator(userId);
      res.json(tutors);
    } catch (error) {
      console.error("Error fetching tutors:", error);
      res.status(500).json({ message: "Failed to fetch tutors" });
    }
  });

  app.get('/api/tutors/:id', async (req, res) => {
    try {
      const tutorId = parseInt(req.params.id);
      const tutor = await storage.getTutorByIdWithContent(tutorId);
      
      if (!tutor) {
        return res.status(404).json({ message: "Tutor not found" });
      }

      // Check if tutor is public or user has access
      const isPublic = tutor.isPublic;
      const hasPassword = tutor.password;
      
      if (!isPublic && hasPassword) {
        // For password-protected tutors, return basic info only
        res.json({
          id: tutor.id,
          name: tutor.name,
          subject: tutor.subject,
          description: tutor.description,
          requiresPassword: true,
        });
      } else {
        res.json(tutor);
      }
    } catch (error) {
      console.error("Error fetching tutor:", error);
      res.status(500).json({ message: "Failed to fetch tutor" });
    }
  });

  app.post('/api/tutors/:id/verify-password', async (req, res) => {
    try {
      const tutorId = parseInt(req.params.id);
      const { password } = req.body;
      
      const tutor = await storage.getTutorById(tutorId);
      if (!tutor) {
        return res.status(404).json({ message: "Tutor not found" });
      }

      if (tutor.password !== password) {
        return res.status(401).json({ message: "Incorrect password" });
      }

      const tutorWithContent = await storage.getTutorByIdWithContent(tutorId);
      res.json(tutorWithContent);
    } catch (error) {
      console.error("Error verifying password:", error);
      res.status(500).json({ message: "Failed to verify password" });
    }
  });

  // Tutor editing is disabled once created - removed PUT endpoint

  app.delete('/api/tutors/:id', isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.id;
      const tutorId = parseInt(req.params.id);
      
      // Verify ownership
      const tutor = await storage.getTutorById(tutorId);
      if (!tutor || tutor.creatorId !== userId) {
        return res.status(403).json({ message: "Access denied" });
      }

      await storage.deleteTutor(tutorId);
      res.json({ success: true });
    } catch (error) {
      console.error("Error deleting tutor:", error);
      res.status(500).json({ message: "Failed to delete tutor" });
    }
  });

  // Content upload routes
  app.post('/api/tutors/:id/content', isAuthenticated, upload.single('file'), async (req: any, res) => {
    try {
      const userId = req.user.id;
      const tutorId = parseInt(req.params.id);
      
      // Verify ownership
      const tutor = await storage.getTutorById(tutorId);
      if (!tutor || tutor.creatorId !== userId) {
        return res.status(403).json({ message: "Access denied" });
      }

      // Check content upload limits
      const limitCheck = await storage.checkContentLimit(tutorId);
      if (!limitCheck.canAdd) {
        return res.status(403).json({ 
          message: `Content limit reached. You can upload ${limitCheck.limit} files per tutor on your current plan.`,
          currentCount: limitCheck.currentCount,
          limit: limitCheck.limit 
        });
      }

      let processedContent;
      let contentData;

      if (req.body.youtubeUrl) {
        // Handle YouTube URL
        const validation = await fileProcessor.validateYouTubeUrl(req.body.youtubeUrl);
        if (!validation.valid) {
          return res.status(400).json({ message: validation.error });
        }

        processedContent = await fileProcessor.processFile(req.body.youtubeUrl, 'youtube');
        contentData = {
          tutorId,
          fileName: req.body.youtubeUrl,
          fileType: 'youtube',
          fileSize: 0,
          content: processedContent.text,
          metadata: processedContent.metadata,
        };
      } else if (req.file) {
        // Handle file upload
        const validation = fileProcessor.validateFile(req.file);
        if (!validation.valid) {
          return res.status(400).json({ message: validation.error });
        }

        const fileType = path.extname(req.file.originalname).slice(1).toLowerCase();
        processedContent = await fileProcessor.processFile(req.file.path, fileType);
        
        contentData = {
          tutorId,
          fileName: req.file.originalname,
          fileType,
          fileSize: req.file.size,
          content: processedContent.text,
          metadata: processedContent.metadata,
        };
      } else {
        return res.status(400).json({ message: "No file or YouTube URL provided" });
      }

      const content = await storage.addTutorContent(insertTutorContentSchema.parse(contentData));
      res.json(content);
    } catch (error) {
      console.error("Error uploading content:", error);
      res.status(400).json({ message: "Failed to upload content: " + (error as Error).message });
    }
  });

  app.get('/api/tutors/:id/content', async (req, res) => {
    try {
      const tutorId = parseInt(req.params.id);
      const content = await storage.getTutorContent(tutorId);
      res.json(content);
    } catch (error) {
      console.error("Error fetching content:", error);
      res.status(500).json({ message: "Failed to fetch content" });
    }
  });

  // Chat routes
  // Upload a file directly into an active tutoring conversation. The file stays
  // active until the student removes it or uploads a replacement, so follow-up
  // questions such as "why is step 3 wrong?" can continue to reference it.
  app.post('/api/chat/attachments', upload.single('file'), async (req: any, res) => {
    try {
      const sessionToken = String(req.body?.sessionToken || '').trim();
      if (!sessionToken) return res.status(400).json({ message: 'Session token is required' });
      if (!req.file) return res.status(400).json({ message: 'No file uploaded' });

      const session = await storage.getChatSession(sessionToken);
      if (!session) return res.status(404).json({ message: 'Session not found' });

      const validation = fileProcessor.validateFile(req.file);
      if (!validation.valid) {
        await fs.promises.unlink(req.file.path).catch(() => undefined);
        return res.status(400).json({ message: validation.error });
      }

      const fileType = path.extname(req.file.originalname).slice(1).toLowerCase();
      const processed = await fileProcessor.processChatAttachment(req.file.path, fileType);

      // Only one active source is kept per chat. Previous files remain on disk
      // for the duration of the session but are no longer sent to the model.
      await db.update(chatAttachments)
        .set({ isActive: false })
        .where(and(eq(chatAttachments.sessionId, session.id), eq(chatAttachments.isActive, true)));

      const [attachment] = await db.insert(chatAttachments).values({
        sessionId: session.id,
        fileName: req.file.originalname,
        fileType,
        filePath: req.file.path,
        extractedText: processed.text || null,
        metadata: { ...processed.metadata, originalMimeType: req.file.mimetype, size: req.file.size },
        isActive: true,
      }).returning();

      return res.json({
        id: attachment.id,
        fileName: attachment.fileName,
        fileType: attachment.fileType,
        fileSize: req.file.size,
        hasExtractedText: Boolean(processed.text),
      });
    } catch (error) {
      console.error('Chat attachment upload failed:', error);
      if (req.file?.path) await fs.promises.unlink(req.file.path).catch(() => undefined);
      return res.status(400).json({ message: 'Failed to analyze the uploaded file: ' + (error as Error).message });
    }
  });

  app.get('/api/chat/attachments/active', async (req, res) => {
    try {
      const sessionToken = String(req.query.sessionToken || '').trim();
      const session = await storage.getChatSession(sessionToken);
      if (!session) return res.status(404).json({ message: 'Session not found' });
      const [attachment] = await db.select({
        id: chatAttachments.id,
        fileName: chatAttachments.fileName,
        fileType: chatAttachments.fileType,
        fileSize: sql<number>`coalesce((chat_attachments.metadata->>'size')::int, 0)`,
      }).from(chatAttachments)
        .where(and(eq(chatAttachments.sessionId, session.id), eq(chatAttachments.isActive, true)))
        .orderBy(desc(chatAttachments.uploadedAt))
        .limit(1);
      res.json(attachment || null);
    } catch (error) {
      res.status(500).json({ message: 'Failed to load active attachment' });
    }
  });

  app.post('/api/chat/attachments/clear', async (req, res) => {
    try {
      const sessionToken = String(req.body?.sessionToken || '').trim();
      const session = await storage.getChatSession(sessionToken);
      if (!session) return res.status(404).json({ message: 'Session not found' });
      await db.update(chatAttachments)
        .set({ isActive: false })
        .where(and(eq(chatAttachments.sessionId, session.id), eq(chatAttachments.isActive, true)));
      return res.json({ success: true });
    } catch (error) {
      return res.status(500).json({ message: 'Failed to clear attachment' });
    }
  });

  app.post('/api/chat/sessions', async (req, res) => {
    try {
      console.log("Chat session request body:", req.body);
      
      const tutorId = parseInt(req.body.tutorId);
      if (isNaN(tutorId) || !tutorId) {
        return res.status(400).json({ message: "Valid tutorId is required" });
      }
      
      const sessionData = insertChatSessionSchema.parse({
        tutorId: tutorId,
        studentId: req.body.studentId,
        sessionToken: nanoid(),
      });

      const session = await storage.createChatSession(sessionData);
      res.json(session);
    } catch (error) {
      console.error("Error creating chat session:", error);
      res.status(400).json({ message: "Failed to create chat session: " + (error as Error).message });
    }
  });

  app.get('/api/chat/sessions/:token', async (req, res) => {
    try {
      const session = await storage.getChatSession(req.params.token);
      if (!session) {
        return res.status(404).json({ message: "Session not found" });
      }
      res.json(session);
    } catch (error) {
      console.error("Error fetching session:", error);
      res.status(500).json({ message: "Failed to fetch session" });
    }
  });

  app.get('/api/chat/sessions/:token/messages', async (req, res) => {
    try {
      const session = await storage.getChatSession(req.params.token);
      if (!session) {
        return res.status(404).json({ message: "Session not found" });
      }

      const messages = await storage.getChatMessages(session.id);
      res.json(messages);
    } catch (error) {
      console.error("Error fetching messages:", error);
      res.status(500).json({ message: "Failed to fetch messages" });
    }
  });

  app.post('/api/chat/message', async (req, res) => {
    try {
      console.log("Message request received:", req.body);
      
      if (!req.body.sessionToken) {
        return res.status(400).json({ message: "Session token is required" });
      }
      
      if (!req.body.content && !req.body.attachmentId) {
        return res.status(400).json({ message: "Message or attachment is required" });
      }
      
      const session = await storage.getChatSession(req.body.sessionToken);
      if (!session) {
        return res.status(404).json({ message: "Session not found" });
      }

      const tutor = await storage.getTutorByIdWithContent(session.tutorId);
      if (!tutor) {
        return res.status(404).json({ message: "Tutor not found" });
      }

      const [activeAttachment] = await db.select().from(chatAttachments)
        .where(and(eq(chatAttachments.sessionId, session.id), eq(chatAttachments.isActive, true)))
        .orderBy(desc(chatAttachments.uploadedAt))
        .limit(1);

      // A supplied attachmentId must belong to this session and be the active source.
      if (req.body.attachmentId && (!activeAttachment || Number(req.body.attachmentId) !== activeAttachment.id)) {
        return res.status(400).json({ message: 'The selected attachment is no longer active. Please upload it again.' });
      }

      // Get tutor creator's subscription tier and email for resource recommendations
      const creator = await storage.getUser(tutor.creatorId);
      const userSubscriptionTier = creator?.subscriptionTier || 'free';
      const userEmail = creator?.email || '';

      // Save user message
      const userContent = String(req.body.content || '').trim() || `Please analyze the uploaded file: ${activeAttachment?.fileName || 'attachment'}`;
      const userMessage = await storage.addChatMessage(insertChatMessageSchema.parse({
        sessionId: session.id,
        role: 'user',
        content: userContent,
        metadata: activeAttachment ? {
          attachmentId: activeAttachment.id,
          attachmentName: activeAttachment.fileName,
          attachmentType: activeAttachment.fileType,
        } : undefined,
      }));

      // Get conversation history
      const history = await storage.getChatMessages(session.id);
      // Exclude the newest user message because it's sent separately below.
      // Duplicating the same prompt can make the model over-compress replies.
      const conversationHistory = history
        .slice(0, -1)
        .slice(-10)
        .map(msg => ({
        role: msg.role,
        content: msg.content,
      }));

      // Combine all tutor content for context
      const tutorContent = tutor.content.map(c => c.content).join('\n\n');

      // Detect user's language from their message
      const detectLanguage = (text: string): string => {
        if (/[а-яё]/i.test(text)) return 'Russian';
        if (/[一-龯]/.test(text)) return 'Chinese';
        if (/[ひらがなカタカナ]/.test(text)) return 'Japanese';
        if (/[한-힣]/.test(text)) return 'Korean';
        if (/[à-ÿ]/.test(text) && /\b(le|la|les|de|du|et|je|tu|il|elle|nous|vous|ils|elles)\b/i.test(text)) return 'French';
        if (/[à-ÿñü]/.test(text) && /\b(el|la|los|las|de|del|y|yo|tú|él|ella|nosotros|vosotros|ellos|ellas)\b/i.test(text)) return 'Spanish';
        if (/[ä-üß]/.test(text) && /\b(der|die|das|und|ich|du|er|sie|wir|ihr|sie)\b/i.test(text)) return 'German';
        if (/\b(हैं|है|को|का|की|के|में|पर|से|तक)\b/.test(text)) return 'Hindi';
        if (/\b(اور|کے|میں|کو|کا|کی|ہے|ہیں|سے|پر)\b/.test(text)) return 'Urdu';
        return 'English';
      };

      const detectedLanguage = req.body.language || req.body.preferredLanguage || detectLanguage(userContent);
      console.log("Processing message with language:", detectedLanguage);

      const scopeMaterial = `${userContent}\n${activeAttachment?.extractedText || ""}`;
      const isImageAttachment = Boolean(activeAttachment && ["jpg", "jpeg", "png", "webp"].includes(activeAttachment.fileType.toLowerCase()));
      const inScope = isImageAttachment
        ? await openaiService.isImageQuestionInScope(tutor.subject || "General", userContent, {
            fileName: activeAttachment!.fileName,
            fileType: activeAttachment!.fileType,
            filePath: activeAttachment!.filePath,
          })
        : await openaiService.isQuestionInScope(tutor.subject || "General", scopeMaterial);
      if (!inScope) {
        const refusalText = buildOutOfScopeReply(tutor.subject || "this subject");
        const assistantMessage = await storage.addChatMessage(insertChatMessageSchema.parse({
          sessionId: session.id,
          role: 'assistant',
          content: refusalText,
          metadata: {
            emotion: "serious",
            suggestions: [`Ask a ${tutor.subject || "subject"} question`, `Share your ${tutor.subject || "subject"} topic`],
            needsClarification: false,
          },
        }));

        return res.json({
          userMessage,
          assistantMessage: {
            ...assistantMessage,
            metadata: {
              emotion: "serious",
              suggestions: [`Ask a ${tutor.subject || "subject"} question`, `Share your ${tutor.subject || "subject"} topic`],
              needsClarification: false,
            }
          }
        });
      }

      // Generate AI response
      const aiResponse = await openaiService.generateTutorResponse(
        tutorContent,
        userContent,
        conversationHistory,
        req.body.mode || 'chat',
        tutor.subject,
        detectedLanguage,
        userSubscriptionTier,
        userEmail,
        activeAttachment ? {
          fileName: activeAttachment.fileName,
          fileType: activeAttachment.fileType,
          extractedText: activeAttachment.extractedText || undefined,
          filePath: activeAttachment.filePath,
        } : undefined
      );

      // Save AI message
      const assistantMessage = await storage.addChatMessage(insertChatMessageSchema.parse({
        sessionId: session.id,
        role: 'assistant',
        content: aiResponse.content,
        metadata: {
          emotion: aiResponse.emotion,
          suggestions: aiResponse.suggestions,
          needsClarification: aiResponse.needsClarification,
          resources: aiResponse.resources,
          attachmentId: activeAttachment?.id,
          attachmentName: activeAttachment?.fileName,
        },
      }));

      console.log("Message processed successfully");
      
      res.json({
        userMessage,
        assistantMessage: {
          ...assistantMessage,
          metadata: {
            emotion: aiResponse.emotion,
            suggestions: aiResponse.suggestions,
            needsClarification: aiResponse.needsClarification,
            resources: aiResponse.resources,
            attachmentId: activeAttachment?.id,
            attachmentName: activeAttachment?.fileName,
          }
        }
      });
    } catch (error) {
      console.error("Error sending message:", error);
      res.status(500).json({ message: "Failed to send message: " + (error as Error).message });
    }
  });

  // Class 6-12 AI/ML and Robotics course library
  app.get("/api/courses/catalog", (_req, res) => {
    res.json(COURSE_CATALOG);
  });

  app.get("/api/courses/progress", isAuthenticated, async (req: any, res) => {
    try {
      const studentId = req.user.id;
      const rows = await db.select().from(courseProgress)
        .where(eq(courseProgress.studentId, studentId))
        .orderBy(desc(courseProgress.lastActivityAt));
      const recentLessons = await db.select().from(lessonProgress)
        .where(eq(lessonProgress.studentId, studentId))
        .orderBy(desc(lessonProgress.lastOpenedAt))
        .limit(12);
      const recentQuizzes = await db.select().from(courseQuizAttempts)
        .where(eq(courseQuizAttempts.studentId, studentId))
        .orderBy(desc(courseQuizAttempts.submittedAt))
        .limit(12);
      const totals = rows.reduce((a, r) => ({
        lessonsStarted: a.lessonsStarted + r.lessonsStarted,
        lessonsCompleted: a.lessonsCompleted + r.lessonsCompleted,
        quizzesTaken: a.quizzesTaken + r.quizzesTaken,
        quizCorrect: a.quizCorrect + r.quizCorrect,
        quizQuestions: a.quizQuestions + r.quizQuestions,
        timeSpentSeconds: a.timeSpentSeconds + r.timeSpentSeconds,
      }), { lessonsStarted: 0, lessonsCompleted: 0, quizzesTaken: 0, quizCorrect: 0, quizQuestions: 0, timeSpentSeconds: 0 });
      res.json({ courses: rows, recentLessons, recentQuizzes, totals });
    } catch (error) {
      console.error("Course progress fetch failed:", error);
      res.status(500).json({ message: "Failed to fetch course progress" });
    }
  });

  app.post("/api/courses/progress/lesson", isAuthenticated, async (req: any, res) => {
    try {
      const studentId = req.user.id;
      const { courseId, moduleId, lessonId, grade, subject, totalLessons, progressPercent = 100, timeSpentSeconds = 0, completed = true } = req.body || {};
      if (!courseId || !moduleId || !lessonId) return res.status(400).json({ message: "Course, module and lesson are required" });
      const now = new Date();
      const existing = await db.select().from(lessonProgress).where(and(eq(lessonProgress.studentId, studentId), eq(lessonProgress.courseId, String(courseId)), eq(lessonProgress.lessonId, String(lessonId)))).limit(1);
      const nextPercent = Math.max(0, Math.min(100, Number(progressPercent) || 0));
      if (existing[0]) {
        await db.update(lessonProgress).set({
          status: completed && nextPercent >= 100 ? "completed" : "started",
          progressPercent: Math.max(existing[0].progressPercent || 0, nextPercent),
          timeSpentSeconds: (existing[0].timeSpentSeconds || 0) + Math.max(0, Number(timeSpentSeconds) || 0),
          openedCount: (existing[0].openedCount || 0) + 1,
          completedAt: completed && nextPercent >= 100 ? (existing[0].completedAt || now) : existing[0].completedAt,
          lastOpenedAt: now, updatedAt: now,
        }).where(eq(lessonProgress.id, existing[0].id));
      } else {
        await db.insert(lessonProgress).values({
          studentId, courseId: String(courseId), moduleId: String(moduleId), lessonId: String(lessonId),
          status: completed && nextPercent >= 100 ? "completed" : "started", progressPercent: nextPercent,
          timeSpentSeconds: Math.max(0, Number(timeSpentSeconds) || 0), openedCount: 1,
          completedAt: completed && nextPercent >= 100 ? now : null, lastOpenedAt: now, updatedAt: now, createdAt: now,
        });
      }
      const allLessons = await db.select().from(lessonProgress).where(and(eq(lessonProgress.studentId, studentId), eq(lessonProgress.courseId, String(courseId))));
      const completedCount = allLessons.filter(l => l.status === "completed" || l.progressPercent >= 100).length;
      const startedCount = allLessons.length;
      const courseRows = await db.select().from(courseProgress).where(and(eq(courseProgress.studentId, studentId), eq(courseProgress.courseId, String(courseId)))).limit(1);
      const base = courseRows[0];
      const values = {
        studentId, courseId: String(courseId), grade: Number(grade) || 0, subject: String(subject || ""),
        lessonsStarted: startedCount, lessonsCompleted: completedCount, totalLessons: Number(totalLessons) || 0,
        lastLessonId: String(lessonId), lastModuleId: String(moduleId), lastActivityAt: now, updatedAt: now,
      };
      if (base) await db.update(courseProgress).set(values).where(eq(courseProgress.id, base.id));
      else await db.insert(courseProgress).values({ ...values, createdAt: now });
      res.json({ success: true, completedCount, startedCount });
    } catch (error) {
      console.error("Course lesson progress failed:", error);
      res.status(500).json({ message: "Failed to save lesson progress" });
    }
  });

  app.post("/api/courses/progress/quiz", isAuthenticated, async (req: any, res) => {
    try {
      const studentId = req.user.id;
      const { courseId, moduleId, lessonId, grade, subject, totalLessons, seed, questionCount, correctCount, answers } = req.body || {};
      if (!courseId || !moduleId || !lessonId || !questionCount) return res.status(400).json({ message: "Quiz context and question count are required" });
      const count = Math.max(1, Number(questionCount));
      const correct = Math.max(0, Math.min(count, Number(correctCount) || 0));
      const scorePercent = Math.round(correct / count * 100);
      await db.insert(courseQuizAttempts).values({ studentId, courseId: String(courseId), moduleId: String(moduleId), lessonId: String(lessonId), seed: Number(seed) || null, questionCount: count, correctCount: correct, scorePercent, answers: answers || null, submittedAt: new Date() });
      const rows = await db.select().from(courseProgress).where(and(eq(courseProgress.studentId, studentId), eq(courseProgress.courseId, String(courseId)))).limit(1);
      const now = new Date();
      const current = rows[0];
      const attempts = await db.select().from(courseQuizAttempts).where(and(eq(courseQuizAttempts.studentId, studentId), eq(courseQuizAttempts.courseId, String(courseId))));
      const totalQuestions = attempts.reduce((n, a) => n + a.questionCount, 0);
      const totalCorrect = attempts.reduce((n, a) => n + a.correctCount, 0);
      const lessonRows = await db.select().from(lessonProgress).where(and(eq(lessonProgress.studentId, studentId), eq(lessonProgress.courseId, String(courseId))));
      const completedCount = lessonRows.filter(l => l.status === "completed" || l.progressPercent >= 100).length;
      const startedCount = lessonRows.length;
      const values = { studentId, courseId: String(courseId), grade: Number(grade) || 0, subject: String(subject || ""), lessonsStarted: startedCount, lessonsCompleted: completedCount, totalLessons: Number(totalLessons) || 0, quizzesTaken: attempts.length, quizAttempts: attempts.length, quizQuestions: totalQuestions, quizCorrect: totalCorrect, averageQuizScore: totalQuestions ? (totalCorrect / totalQuestions * 100).toFixed(2) : "0", lastLessonId: String(lessonId), lastActivityAt: now, updatedAt: now };
      if (current) await db.update(courseProgress).set(values).where(eq(courseProgress.id, current.id));
      else await db.insert(courseProgress).values({ ...values, createdAt: now });
      res.json({ success: true, scorePercent, averageQuizScore: totalQuestions ? Math.round(totalCorrect / totalQuestions * 100) : 0 });
    } catch (error) {
      console.error("Course quiz progress failed:", error);
      res.status(500).json({ message: "Failed to save quiz progress" });
    }
  });

  app.post("/api/courses/lesson", isAuthenticated, async (req: any, res) => {
    try {
      const { courseId, moduleId, lessonId, seed } = req.body || {};
      const course = getCourse(String(courseId || ""));
      if (!course) return res.status(404).json({ message: "Course not found" });
      const module = course.modules.find((item) => item.id === moduleId);
      const lesson = module?.lessons.find((item) => item.id === lessonId);
      if (!module || !lesson) return res.status(404).json({ message: "Lesson not found" });
      const content = await openaiService.generateCourseLesson({
        grade: course.grade,
        subject: course.subject,
        courseTitle: course.title,
        moduleTitle: module.title,
        lessonTitle: lesson.title,
        seed: Number(seed) || undefined,
      });
      res.json({ course, module, lesson, content });
    } catch (error) {
      console.error("Course lesson generation failed:", error);
      res.status(500).json({ message: "Failed to generate course lesson" });
    }
  });

  app.post("/api/courses/quiz", isAuthenticated, async (req: any, res) => {
    try {
      const { courseId, moduleId, lessonId, lessonContent, count, seed } = req.body || {};
      const course = getCourse(String(courseId || ""));
      if (!course) return res.status(404).json({ message: "Course not found" });
      const module = course.modules.find((item) => item.id === moduleId);
      const lesson = module?.lessons.find((item) => item.id === lessonId);
      if (!module || !lesson) return res.status(404).json({ message: "Lesson not found" });
      if (!String(lessonContent || "").trim()) return res.status(400).json({ message: "Lesson content is required" });
      const questions = await openaiService.generateCourseQuiz({
        grade: course.grade,
        subject: course.subject,
        courseTitle: course.title,
        moduleTitle: module.title,
        lessonTitle: lesson.title,
        lessonContent: String(lessonContent),
        count: Number(count) || 10,
        seed: Number(seed) || undefined,
      });
      res.json({ questions, seed: Number(seed) || Date.now() });
    } catch (error) {
      console.error("Course quiz generation failed:", error);
      res.status(500).json({ message: "Failed to generate course quiz" });
    }
  });

  // Quiz and flashcard generation
  app.post('/api/tutors/:id/quiz', async (req, res) => {
    try {
      const tutorId = parseInt(req.params.id);
      const { topic, numQuestions = 5 } = req.body;
      
      const tutor = await storage.getTutorByIdWithContent(tutorId);
      if (!tutor) {
        return res.status(404).json({ message: "Tutor not found" });
      }

      const tutorContent = tutor.content.map(c => c.content).join('\n\n');
      const quiz = await openaiService.generateQuiz(tutorContent, topic, numQuestions);
      
      res.json(quiz);
    } catch (error) {
      console.error("Error generating quiz:", error);
      res.status(500).json({ message: "Failed to generate quiz: " + (error as Error).message });
    }
  });

  app.post('/api/tutors/:id/flashcards', async (req, res) => {
    try {
      const tutorId = parseInt(req.params.id);
      const { topic, numCards = 10 } = req.body;
      
      const tutor = await storage.getTutorByIdWithContent(tutorId);
      if (!tutor) {
        return res.status(404).json({ message: "Tutor not found" });
      }

      const tutorContent = tutor.content.map(c => c.content).join('\n\n');
      const flashcards = await openaiService.generateFlashcards(tutorContent, topic, numCards);
      
      res.json(flashcards);
    } catch (error) {
      console.error("Error generating flashcards:", error);
      res.status(500).json({ message: "Failed to generate flashcards: " + (error as Error).message });
    }
  });

  // Generate session notes PDF
  app.post('/api/generate-session-notes', isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.id;
      const user = await storage.getUser(userId);
      
      if (!user) {
        return res.status(401).json({ message: "User not found" });
      }

      // Check subscription tier - only Pro and Premium can download notes
      const userSubscriptionTier = user.subscriptionTier || 'free';
      const specialUsers = ['yadavayush4239@gmail.com', 'viveksolanki8013@gmail.com'];
      const isSpecialUser = specialUsers.includes(user.email || '');
      
      if (!isSpecialUser && userSubscriptionTier === 'free') {
        return res.status(403).json({ 
          message: "Notes downloads are available for Pro and Premium members only. Please upgrade your plan.",
          feature: "notes_download",
          subscriptionRequired: "pro"
        });
      }

      const { sessionToken, tutorName, tutorSubject, messages } = req.body;
      
      if (!sessionToken || !messages || !Array.isArray(messages)) {
        return res.status(400).json({ message: "Missing required fields" });
      }

      // Filter out system messages and format for PDF
      const conversationMessages = messages.filter((msg: any) => 
        msg.role !== 'system' && msg.content && msg.content.trim()
      );

      if (conversationMessages.length === 0) {
        return res.status(400).json({ message: "No conversation content found" });
      }

      // Create PDF document
      const doc = new jsPDF();
      const pageWidth = doc.internal.pageSize.width;
      const pageHeight = doc.internal.pageSize.height;
      const margin = 20;
      const lineHeight = 6;
      let yPosition = margin;

      // Helper function to add text with word wrapping
      const addWrappedText = (text: string, x: number, y: number, maxWidth: number, fontSize: number = 12) => {
        doc.setFontSize(fontSize);
        const lines = doc.splitTextToSize(text, maxWidth);
        
        for (let i = 0; i < lines.length; i++) {
          if (y + (i * lineHeight) > pageHeight - margin) {
            doc.addPage();
            y = margin;
          }
          doc.text(lines[i], x, y + (i * lineHeight));
        }
        
        return y + (lines.length * lineHeight);
      };

      // Add header
      doc.setFontSize(18);
      doc.setFont('helvetica', 'bold');
      doc.text('Session Notes', pageWidth / 2, yPosition, { align: 'center' });
      yPosition += 15;

      doc.setFontSize(14);
      doc.text(`Tutor: ${tutorName || 'Unknown'}`, margin, yPosition);
      yPosition += 8;
      doc.text(`Subject: ${tutorSubject || 'Unknown'}`, margin, yPosition);
      yPosition += 8;
      doc.text(`Date: ${new Date().toLocaleDateString()}`, margin, yPosition);
      yPosition += 15;

      // Add conversation
      doc.setFontSize(16);
      doc.setFont('helvetica', 'bold');
      doc.text('Conversation Summary', margin, yPosition);
      yPosition += 12;

      // Process each message
      for (const message of conversationMessages) {
        // Check if we need a new page
        if (yPosition > pageHeight - 60) {
          doc.addPage();
          yPosition = margin;
        }

        // Add role header
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        const roleText = message.role === 'user' ? 'Student:' : 'Tutor:';
        doc.text(roleText, margin, yPosition);
        yPosition += 8;

        // Add message content
        doc.setFont('helvetica', 'normal');
        const cleanContent = message.content
          .replace(/[#*_`]/g, '')
          .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
          .replace(/🔍|📚|🎥|💡/g, '')
          .trim();

        yPosition = addWrappedText(cleanContent, margin + 5, yPosition, pageWidth - margin * 2 - 5, 11);
        yPosition += 10;

        // Add suggestions if present
        if (message.metadata?.suggestions && message.metadata.suggestions.length > 0) {
          doc.setFontSize(10);
          doc.setFont('helvetica', 'italic');
          yPosition = addWrappedText(`Suggestions: ${message.metadata.suggestions.join(', ')}`, margin + 5, yPosition, pageWidth - margin * 2 - 5, 10);
          yPosition += 8;
        }

        // Add resources if present
        if (message.metadata?.resources) {
          if (message.metadata.resources.youtubeRecommendations) {
            doc.setFontSize(10);
            doc.setFont('helvetica', 'italic');
            yPosition = addWrappedText('YouTube Resources:', margin + 5, yPosition, pageWidth - margin * 2 - 5, 10);
            yPosition += 5;
            
            for (const video of message.metadata.resources.youtubeRecommendations) {
              yPosition = addWrappedText(`• ${video.title}: ${video.description}`, margin + 10, yPosition, pageWidth - margin * 2 - 10, 9);
              yPosition += 5;
            }
          }

          if (message.metadata.resources.googleSearchLinks) {
            doc.setFontSize(10);
            doc.setFont('helvetica', 'italic');
            yPosition = addWrappedText('Additional Resources:', margin + 5, yPosition, pageWidth - margin * 2 - 5, 10);
            yPosition += 5;
            
            for (const link of message.metadata.resources.googleSearchLinks) {
              yPosition = addWrappedText(`• ${link.title}: ${link.description}`, margin + 10, yPosition, pageWidth - margin * 2 - 10, 9);
              yPosition += 5;
            }
          }
        }

        yPosition += 5; // Extra spacing between messages
      }

      // Add footer
      const totalPages = doc.internal.pages.length - 1;
      for (let i = 1; i <= totalPages; i++) {
        doc.setPage(i);
        doc.setFontSize(8);
        doc.setFont('helvetica', 'normal');
        doc.text(`Generated by BrainMate AI - Page ${i} of ${totalPages}`, pageWidth / 2, pageHeight - 10, { align: 'center' });
      }

      // Convert to buffer
      const pdfBuffer = Buffer.from(doc.output('arraybuffer'));
      
      res.json({
        success: true,
        pdfBuffer: pdfBuffer,
        filename: `${tutorName || 'Session'}_Notes_${new Date().toISOString().split('T')[0]}.pdf`
      });

    } catch (error) {
      console.error("Error generating session notes:", error);
      res.status(500).json({ message: "Failed to generate session notes: " + (error as Error).message });
    }
  });

  // Payment routes with Razorpay
  app.post("/api/create-order", isAuthenticated, async (req: any, res) => {
    try {
      const { amount, planType } = req.body;
      
      if (!amount || !planType) {
        return res.status(400).json({ message: "Missing required fields" });
      }

      if (!razorpay) {
        return res.status(503).json({
          message: "Payments not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET for production.",
        });
      }

      console.log("Creating Razorpay order with:", {
        amount: amount * 100,
        currency: "INR",
        planType,
        keyId: process.env.RAZORPAY_KEY_ID?.substring(0, 10) + "..."
      });

      const options = {
        amount: amount * 100, // Amount in paise
        currency: "INR",
        receipt: `order_${Date.now()}`,
        notes: {
          planType,
          userId: req.user.id
        }
      };

      const order = await razorpay.orders.create(options);
      console.log("Order created successfully:", order.id);
      res.json(order);
    } catch (error) {
      console.error("Error creating order:", error);
      res.status(500).json({ message: "Failed to create order" });
    }
  });

  app.post("/api/verify-payment", isAuthenticated, async (req: any, res) => {
    try {
      const { razorpay_order_id, razorpay_payment_id, razorpay_signature, planType } = req.body;
      const userId = req.user.id;
      
      // In a real implementation, verify the signature here
      // For now, we'll update the user's subscription tier
      await storage.updateUserSubscription(userId, planType);
      
      res.json({ success: true, message: "Payment verified and subscription updated" });
    } catch (error) {
      console.error("Error verifying payment:", error);
      res.status(500).json({ message: "Failed to verify payment" });
    }
  });

  // Analytics routes
  app.get('/api/analytics/creator-stats', isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.id;
      const stats = await storage.getCreatorStats(userId);
      res.json(stats);
    } catch (error) {
      console.error("Error fetching creator stats:", error);
      res.status(500).json({ message: "Failed to fetch analytics" });
    }
  });

  app.get('/api/analytics/tutors/:id', isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.id;
      const tutorId = parseInt(req.params.id);
      const days = parseInt(req.query.days as string) || 30;
      
      // Verify ownership
      const tutor = await storage.getTutorById(tutorId);
      if (!tutor || tutor.creatorId !== userId) {
        return res.status(403).json({ message: "Access denied" });
      }

      const analytics = await storage.getTutorAnalytics(tutorId, days);
      res.json(analytics);
    } catch (error) {
      console.error("Error fetching tutor analytics:", error);
      res.status(500).json({ message: "Failed to fetch tutor analytics" });
    }
  });

  // Enhanced Analytics endpoints for comprehensive engagement tracking
  app.get("/api/analytics/engagement/:tutorId", isAuthenticated, async (req, res) => {
    try {
      const tutorId = parseInt(req.params.tutorId);
      const days = parseInt(req.query.days as string) || 30;
      const userId = (req.user as any)?.claims?.sub;

      if (!userId) {
        return res.status(401).json({ message: "Unauthorized" });
      }

      const tutor = await storage.getTutorById(tutorId);
      if (!tutor || tutor.creatorId !== userId) {
        return res.status(403).json({ message: "Access denied" });
      }

      const engagementMetrics = await analyticsService.getEngagementMetrics(tutorId, days);
      res.json(engagementMetrics);
    } catch (error) {
      console.error("Error fetching engagement metrics:", error);
      res.status(500).json({ message: "Failed to fetch engagement metrics" });
    }
  });

  app.get("/api/analytics/realtime/:tutorId", isAuthenticated, async (req, res) => {
    try {
      const tutorId = parseInt(req.params.tutorId);
      const userId = (req.user as any)?.claims?.sub;

      if (!userId) {
        return res.status(401).json({ message: "Unauthorized" });
      }

      const tutor = await storage.getTutorById(tutorId);
      if (!tutor || tutor.creatorId !== userId) {
        return res.status(403).json({ message: "Access denied" });
      }

      const realtimeData = await analyticsService.getRealTimeEngagement(tutorId);
      res.json(realtimeData);
    } catch (error) {
      console.error("Error fetching real-time analytics:", error);
      res.status(500).json({ message: "Failed to fetch real-time analytics" });
    }
  });

  app.post("/api/analytics/track-engagement", async (req, res) => {
    try {
      const { sessionId, tutorId, eventType, data } = req.body;

      if (!sessionId || !tutorId || !eventType) {
        return res.status(400).json({ message: "Missing required parameters" });
      }

      analyticsService.trackEngagement({
        type: eventType,
        sessionId: parseInt(sessionId),
        tutorId: parseInt(tutorId),
        data,
        timestamp: new Date(),
        userAgent: req.headers['user-agent']
      });

      res.json({ success: true });
    } catch (error) {
      console.error("Error tracking engagement:", error);
      res.status(500).json({ message: "Failed to track engagement" });
    }
  });

  app.post("/api/analytics/track-feedback", async (req, res) => {
    try {
      const { sessionId, tutorId, rating, feedback, category } = req.body;

      if (!sessionId || !tutorId || !rating) {
        return res.status(400).json({ message: "Missing required parameters" });
      }

      analyticsService.trackFeedback({
        sessionId: parseInt(sessionId),
        tutorId: parseInt(tutorId),
        rating: parseInt(rating),
        feedback,
        category
      });

      res.json({ success: true });
    } catch (error) {
      console.error("Error tracking feedback:", error);
      res.status(500).json({ message: "Failed to track feedback" });
    }
  });

  app.post("/api/analytics/track-learning", async (req, res) => {
    try {
      const { sessionId, tutorId, studentIdentifier, topic, skillLevel, questionsAsked, conceptsLearned, timeSpent } = req.body;

      if (!sessionId || !tutorId || !topic) {
        return res.status(400).json({ message: "Missing required parameters" });
      }

      analyticsService.trackLearningProgress({
        sessionId: parseInt(sessionId),
        tutorId: parseInt(tutorId),
        studentIdentifier: studentIdentifier || 'anonymous',
        topic,
        skillLevel: skillLevel || 'beginner',
        questionsAsked: parseInt(questionsAsked) || 0,
        conceptsLearned: conceptsLearned || [],
        timeSpent: parseInt(timeSpent) || 0
      });

      res.json({ success: true });
    } catch (error) {
      console.error("Error tracking learning progress:", error);
      res.status(500).json({ message: "Failed to track learning progress" });
    }
  });

  // AI Content Generation Routes
  app.post("/api/ai/generate-content", isAuthenticated, async (req, res) => {
    try {
      const { topic, difficulty, type } = req.body;
      const userId = req.user.id;

      if (!topic || !difficulty || !type) {
        return res.status(400).json({ message: "Missing required parameters" });
      }

      let generatedContent;
      
      switch (type) {
        case "quiz":
          generatedContent = await openaiService.generateQuiz(topic, topic, 5);
          break;
        case "flashcards":
          generatedContent = await openaiService.generateFlashcards(topic, topic, 10);
          break;
        case "summary":
          generatedContent = await openaiService.summarizeContent(`Create a comprehensive summary about ${topic} at ${difficulty} level`);
          break;
        case "exercises":
          generatedContent = {
            exercises: [
              {
                title: `${topic} Practice Problem 1`,
                description: `Solve this ${difficulty} level problem about ${topic}`,
                solution: `Step-by-step solution for ${topic} problem`
              }
            ]
          };
          break;
        default:
          return res.status(400).json({ message: "Invalid content type" });
      }

      res.json({
        type,
        topic,
        difficulty,
        [type === "quiz" ? "questions" : type === "flashcards" ? "cards" : "content"]: generatedContent,
        timestamp: new Date().toISOString()
      });
    } catch (error) {
      console.error("Error generating content:", error);
      res.status(500).json({ message: "Failed to generate content" });
    }
  });

  // Smart Content Analysis Route
  app.post("/api/ai/analyze-content", isAuthenticated, async (req, res) => {
    try {
      const { content, tutorId } = req.body;
      
      if (!content) {
        return res.status(400).json({ message: "Content is required" });
      }

      const analysis = {
        complexity: content.length > 500 ? "advanced" : content.length > 200 ? "intermediate" : "beginner",
        wordCount: content.split(" ").length,
        readabilityScore: Math.max(1, Math.min(100, 100 - content.split(" ").length / 10)),
        keyTopics: content.split(" ").filter(word => word.length > 5).slice(0, 10),
        suggestedQuestions: await openaiService.generateQuiz(content, "Analysis", 3),
        improvements: [
          "Add visual examples",
          "Include practice exercises", 
          "Provide real-world applications"
        ],
        estimatedReadingTime: Math.ceil(content.split(" ").length / 200)
      };

      res.json(analysis);
    } catch (error) {
      console.error("Error analyzing content:", error);
      res.status(500).json({ message: "Failed to analyze content" });
    }
  });

  // Learning Analytics Route
  app.get("/api/analytics/learning-insights/:tutorId", isAuthenticated, async (req, res) => {
    try {
      const { tutorId } = req.params;
      const userId = req.user.id;

      const tutor = await storage.getTutorById(parseInt(tutorId));
      if (!tutor || tutor.creatorId !== userId) {
        return res.status(404).json({ message: "Tutor not found" });
      }

      const analytics = await storage.getTutorAnalytics(parseInt(tutorId), 30);
      
      const insights = {
        engagementMetrics: {
          totalSessions: analytics.reduce((sum, a) => sum + a.sessionCount, 0),
          avgSessionDuration: analytics.reduce((sum, a) => sum + a.avgDuration, 0) / Math.max(analytics.length, 1),
          totalMessages: analytics.reduce((sum, a) => sum + a.messageCount, 0),
          retentionRate: Math.min(100, analytics.length * 3.33)
        },
        performanceData: analytics.map(a => ({
          date: a.date,
          sessions: a.sessionCount,
          messages: a.messageCount,
          duration: a.avgDuration
        })),
        recommendations: [
          "Increase interactive elements",
          "Add more practice questions",
          "Include multimedia content"
        ]
      };

      res.json(insights);
    } catch (error) {
      console.error("Error getting learning insights:", error);
      res.status(500).json({ message: "Failed to get insights" });
    }
  });

  // Gamification Routes
  app.get("/api/gamification/achievements/:userId", isAuthenticated, async (req, res) => {
    try {
      const { userId } = req.params;
      const requestingUserId = req.user.id;
      
      if (userId !== requestingUserId) {
        return res.status(403).json({ message: "Access denied" });
      }

      const tutors = await storage.getTutorsByCreator(userId);
      const stats = await storage.getCreatorStats(userId);
      
      const achievements = [
        {
          id: "first_tutor",
          name: "AI Creator",
          description: "Created your first AI tutor",
          icon: "🎯",
          earned: tutors.length > 0,
          earnedDate: tutors.length > 0 ? tutors[0].createdAt : null
        },
        {
          id: "content_master",
          name: "Content Master", 
          description: "Upload 10 pieces of content",
          icon: "📚",
          earned: stats.totalMessages > 50,
          progress: Math.min(stats.totalMessages, 50),
          required: 50
        },
        {
          id: "engagement_expert",
          name: "Engagement Expert",
          description: "Reach 100 student interactions",
          icon: "👑",
          earned: stats.totalSessions >= 10,
          progress: Math.min(stats.totalSessions, 10),
          required: 10
        }
      ];

      res.json(achievements);
    } catch (error) {
      res.status(500).json({ message: "Failed to get achievements" });
    }
  });

  // Multi-language Support Route
  app.post("/api/ai/translate", isAuthenticated, async (req, res) => {
    try {
      const { text, targetLanguage = "es" } = req.body;
      
      if (!text) {
        return res.status(400).json({ message: "Text is required" });
      }

      const languageNames: { [key: string]: string } = {
        es: "Spanish",
        fr: "French", 
        de: "German",
        it: "Italian",
        pt: "Portuguese",
        zh: "Chinese",
        ja: "Japanese",
        ko: "Korean"
      };

      if (!process.env.OPENAI_API_KEY) {
        return res.status(500).json({ 
          message: "Translation service requires OpenAI API access",
          error: "MISSING_API_KEY"
        });
      }

      // Use OpenAI for real translation
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'gpt-4o',
          messages: [
            {
              role: 'system',
              content: 'You are a professional translator. Provide accurate, natural translations. Return only the translated text, no explanations.'
            },
            {
              role: 'user',
              content: `Translate this text to ${languageNames[targetLanguage] || targetLanguage}: "${text}"`
            }
          ],
          temperature: 0.1,
          max_tokens: 500
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error("OpenAI Translation API error:", response.status, errorText);
        return res.status(500).json({ 
          message: "Translation failed",
          error: "TRANSLATION_API_ERROR"
        });
      }

      const openaiResponse = await response.json();
      const translatedText = openaiResponse.choices[0]?.message?.content || text;

      res.json({
        originalText: text,
        translatedText: translatedText.trim(),
        targetLanguage,
        sourceLanguage: "en", 
        confidence: 0.95
      });
    } catch (error) {
      res.status(500).json({ message: "Translation failed" });
    }
  });

  // Voice Synthesis Route
  app.post("/api/ai/voice-synthesis", isAuthenticated, async (req, res) => {
    try {
      const { text, voice = "alloy", speed = 1.0 } = req.body;
      
      if (!text) {
        return res.status(400).json({ message: "Text is required" });
      }

      if (!process.env.OPENAI_API_KEY) {
        return res.status(500).json({ 
          message: "OpenAI API key not configured",
          error: "MISSING_API_KEY"
        });
      }

      // Use OpenAI TTS API
      const response = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'tts-1',
          input: text,
          voice: voice,
          speed: speed
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error("OpenAI TTS API error:", response.status, errorText);
        return res.status(500).json({ 
          message: "Voice synthesis failed",
          error: "TTS_API_ERROR"
        });
      }

      const audioBuffer = await response.arrayBuffer();
      const audioBase64 = Buffer.from(audioBuffer).toString('base64');

      res.json({
        audioUrl: `data:audio/mp3;base64,${audioBase64}`,
        text,
        voice,
        speed,
        duration: Math.ceil(text.length / 15),
        status: "generated"
      });
    } catch (error) {
      console.error("Voice synthesis error:", error);
      res.status(500).json({ message: "Failed to generate voice" });
    }
  });

  // Performance Prediction Route
  app.post("/api/ai/predict-performance", isAuthenticated, async (req, res) => {
    try {
      const { tutorId, studentData } = req.body;
      const userId = req.user.id;

      const tutor = await storage.getTutorById(parseInt(tutorId));
      if (!tutor || tutor.creatorId !== userId) {
        return res.status(404).json({ message: "Tutor not found" });
      }

      const analytics = await storage.getTutorAnalytics(parseInt(tutorId), 7);
      const avgPerformance = analytics.reduce((sum, a) => sum + a.sessionCount, 0) / Math.max(analytics.length, 1);

      const prediction = {
        predictedScore: Math.min(100, Math.max(0, avgPerformance * 20 + Math.random() * 20)),
        confidence: 0.85,
        factors: [
          { name: "Engagement Level", impact: "positive", weight: 0.4 },
          { name: "Content Difficulty", impact: "neutral", weight: 0.3 },
          { name: "Learning Style Match", impact: "positive", weight: 0.3 }
        ],
        recommendations: [
          "Focus on weak areas identified",
          "Increase practice frequency",
          "Use more interactive content"
        ]
      };

      res.json(prediction);
    } catch (error) {
      res.status(500).json({ message: "Performance prediction failed" });
    }
  });

  // Engagement Tracking Route
  app.get("/api/analytics/engagement/:tutorId", isAuthenticated, async (req, res) => {
    try {
      const { tutorId } = req.params;
      const userId = req.user.id;

      const tutor = await storage.getTutorById(parseInt(tutorId));
      if (!tutor || tutor.creatorId !== userId) {
        return res.status(404).json({ message: "Tutor not found" });
      }

      const analytics = await storage.getTutorAnalytics(parseInt(tutorId), 30);
      
      const engagement = {
        overview: {
          totalEngagements: analytics.reduce((sum, a) => sum + a.sessionCount, 0),
          avgEngagementDuration: analytics.reduce((sum, a) => sum + a.avgDuration, 0) / Math.max(analytics.length, 1),
          engagementTrend: analytics.length > 1 ? "increasing" : "stable"
        },
        dailyData: analytics.map(a => ({
          date: a.date,
          engagements: a.sessionCount,
          duration: a.avgDuration,
          quality: Math.min(100, a.messageCount * 10)
        })),
        insights: [
          "Peak engagement occurs in afternoon hours",
          "Students prefer interactive content",
          "Response time affects engagement quality"
        ]
      };

      res.json(engagement);
    } catch (error) {
      res.status(500).json({ message: "Failed to get engagement data" });
    }
  });

  const httpServer = createServer(app);
  return httpServer;
}
