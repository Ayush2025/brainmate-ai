import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

export interface ProcessedContent {
  text: string;
  metadata: {
    pageCount?: number;
    wordCount: number;
    fileType: string;
    processingDate: Date;
  };
}

export class FileProcessor {
  async processFile(filePath: string, fileType: string): Promise<ProcessedContent> {
    try {
      switch (fileType.toLowerCase()) {
        case 'txt':
          return this.processTxtFile(filePath);
        case 'pdf':
          return this.processPdfFile(filePath);
        case 'docx':
          return this.processDocxFile(filePath);
        case 'youtube':
          return this.processYouTubeUrl(filePath);
        default:
          throw new Error(`Unsupported file type: ${fileType}`);
      }
    } catch (error) {
      console.error(`Error processing ${fileType} file:`, error);
      throw new Error(`Failed to process ${fileType} file: ` + (error as Error).message);
    }
  }

  private async processTxtFile(filePath: string): Promise<ProcessedContent> {
    const text = await fs.promises.readFile(filePath, 'utf-8');
    const wordCount = text.split(/\s+/).filter(word => word.length > 0).length;

    return {
      text,
      metadata: {
        wordCount,
        fileType: 'txt',
        processingDate: new Date(),
      },
    };
  }

  private async processPdfFile(filePath: string): Promise<ProcessedContent> {
    // Prefer the portable pdf-parse package. If it is unavailable, fall back to
    // pdftotext when the host provides Poppler. This also makes local development
    // work on machines that already have the command-line utility installed.
    try {
      const mod: any = await import("pdf-parse");
      const parser = mod.default || mod;
      const buffer = await fs.promises.readFile(filePath);
      const parsed = await parser(buffer);
      const text = String(parsed.text || "").trim();
      if (text) {
        return {
          text,
          metadata: {
            pageCount: parsed.numpages,
            wordCount: text.split(/\s+/).filter(Boolean).length,
            fileType: "pdf",
            processingDate: new Date(),
          },
        };
      }
    } catch (error) {
      console.warn("pdf-parse unavailable/failed; trying pdftotext:", error);
    }

    try {
      const { stdout } = await execFileAsync("pdftotext", ["-layout", filePath, "-"]);
      const text = String(stdout || "").trim();
      if (text) {
        return {
          text,
          metadata: {
            wordCount: text.split(/\s+/).filter(Boolean).length,
            fileType: "pdf",
            processingDate: new Date(),
          },
        };
      }
    } catch (error) {
      console.warn("pdftotext unavailable/failed:", error);
    }

    throw new Error("This PDF does not contain extractable text. Please upload a clearer PDF or an image of the question.");
  }

  private async processDocxFile(filePath: string): Promise<ProcessedContent> {
    try {
      const mammoth: any = await import("mammoth");
      const result = await mammoth.extractRawText({ path: filePath });
      const text = String(result.value || "").trim();
      if (!text) throw new Error("The DOCX file contains no readable text.");
      return {
        text,
        metadata: {
          wordCount: text.split(/\s+/).filter(Boolean).length,
          fileType: "docx",
          processingDate: new Date(),
        },
      };
    } catch (error) {
      throw new Error(`Unable to read DOCX: ${(error as Error).message}`);
    }
  }

  private async processYouTubeUrl(url: string): Promise<ProcessedContent> {
    // For now, return a placeholder. In a real implementation, you would use YouTube API
    // or ytdl-core for video processing
    const placeholder = `YouTube processing not fully implemented. URL: ${url}
    
    This would typically:
    - Extract video transcripts using YouTube API
    - Download and process audio using ytdl-core
    - Generate transcripts using speech-to-text services
    - Extract key timestamps and chapters
    
    The extracted transcript would be formatted for AI training with proper segmentation.`;

    return {
      text: placeholder,
      metadata: {
        wordCount: placeholder.split(/\s+/).length,
        fileType: 'youtube',
        processingDate: new Date(),
      },
    };
  }

  async processChatAttachment(filePath: string, fileType: string): Promise<ProcessedContent> {
    const normalized = fileType.toLowerCase();
    if (["jpg", "jpeg", "png", "webp"].includes(normalized)) {
      return {
        text: "",
        metadata: {
          wordCount: 0,
          fileType: normalized,
          processingDate: new Date(),
        },
      };
    }
    return this.processFile(filePath, normalized);
  }

  validateFile(file: any): { valid: boolean; error?: string } {
    const maxSize = 50 * 1024 * 1024; // 50MB
    const allowedTypes = ['txt', 'pdf', 'docx', 'pptx', 'jpg', 'jpeg', 'png', 'webp'];
    
    if (!file) {
      return { valid: false, error: 'No file provided' };
    }
    
    if (file.size > maxSize) {
      return { valid: false, error: 'File size exceeds 50MB limit' };
    }

    const fileExtension = path.extname(file.originalname).slice(1).toLowerCase();
    if (["jpg", "jpeg", "png", "webp"].includes(fileExtension) && file.size > 2.5 * 1024 * 1024) {
      return { valid: false, error: 'Images must be 3MB or smaller for accurate visual analysis.' };
    }
    
    if (!allowedTypes.includes(fileExtension)) {
      return { valid: false, error: `File type .${fileExtension} not supported` };
    }
    
    return { valid: true };
  }

  async validateYouTubeUrl(url: string): Promise<{ valid: boolean; error?: string }> {
    const youtubeRegex = /^(https?:\/\/)?(www\.)?(youtube\.com\/watch\?v=|youtu\.be\/)[\w-]+/;
    
    if (!youtubeRegex.test(url)) {
      return { valid: false, error: 'Invalid YouTube URL format' };
    }
    
    return { valid: true };
  }
}

export const fileProcessor = new FileProcessor();
