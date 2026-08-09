import {
  pgTable,
  text,
  varchar,
  timestamp,
  jsonb,
  index,
  serial,
  boolean,
  integer,
  decimal,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { relations } from "drizzle-orm";

// Session storage table (required for Replit Auth)
export const sessions = pgTable(
  "sessions",
  {
    sid: varchar("sid").primaryKey(),
    sess: jsonb("sess").notNull(),
    expire: timestamp("expire").notNull(),
  },
  (table) => [index("IDX_session_expire").on(table.expire)],
);

// User storage table for simple authentication
export const users = pgTable("users", {
  id: varchar("id").primaryKey().notNull(),
  email: varchar("email").unique().notNull(),
  password: varchar("password").notNull(),
  firstName: varchar("first_name"),
  lastName: varchar("last_name"),
  profileImageUrl: varchar("profile_image_url"),
  role: varchar("role").default("educator").notNull(), // educator, student, admin
  subscriptionTier: varchar("subscription_tier").default("free").notNull(), // free, pro, premium
  razorpayCustomerId: varchar("razorpay_customer_id"),
  razorpaySubscriptionId: varchar("razorpay_subscription_id"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// AI Tutors created by educators
export const tutors = pgTable("tutors", {
  id: serial("id").primaryKey(),
  name: varchar("name").notNull(),
  subject: varchar("subject").notNull(),
  description: text("description"),
  creatorId: varchar("creator_id").notNull().references(() => users.id),
  isPublic: boolean("is_public").default(false),
  isActive: boolean("is_active").default(true),
  password: varchar("password"), // for password-protected access
  avatarStyle: varchar("avatar_style").default("default"),
  voiceSettings: jsonb("voice_settings"),
  branding: jsonb("branding"), // custom colors, logo, etc.
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Content uploaded to train tutors
export const tutorContent = pgTable("tutor_content", {
  id: serial("id").primaryKey(),
  tutorId: integer("tutor_id").notNull().references(() => tutors.id),
  fileName: varchar("file_name").notNull(),
  fileType: varchar("file_type").notNull(), // pdf, docx, txt, youtube, etc.
  fileSize: integer("file_size"),
  content: text("content"), // processed text content
  metadata: jsonb("metadata"), // additional file info
  uploadedAt: timestamp("uploaded_at").defaultNow(),
});

// Chat sessions between students and tutors
export const chatSessions = pgTable("chat_sessions", {
  id: serial("id").primaryKey(),
  tutorId: integer("tutor_id").notNull().references(() => tutors.id),
  studentId: varchar("student_id"), // null for anonymous users
  sessionToken: varchar("session_token").notNull().unique(), // for anonymous access
  startedAt: timestamp("started_at").defaultNow(),
  lastActiveAt: timestamp("last_active_at").defaultNow(),
  messageCount: integer("message_count").default(0),
  duration: integer("duration").default(0), // in seconds
});

// Individual chat messages
export const chatMessages = pgTable("chat_messages", {
  id: serial("id").primaryKey(),
  sessionId: integer("session_id").notNull().references(() => chatSessions.id),
  role: varchar("role").notNull(), // user, assistant
  content: text("content").notNull(),
  timestamp: timestamp("timestamp").defaultNow(),
  metadata: jsonb("metadata"), // voice settings, emotion, etc.
});


// Files attached directly to a tutoring conversation. The active attachment
// remains available for follow-up questions until the student removes it or
// uploads a replacement.
export const chatAttachments = pgTable("chat_attachments", {
  id: serial("id").primaryKey(),
  sessionId: integer("session_id").notNull().references(() => chatSessions.id),
  fileName: varchar("file_name").notNull(),
  fileType: varchar("file_type").notNull(),
  filePath: text("file_path").notNull(),
  extractedText: text("extracted_text"),
  metadata: jsonb("metadata"),
  isActive: boolean("is_active").default(true).notNull(),
  uploadedAt: timestamp("uploaded_at").defaultNow(),
});

// Analytics for educators
export const tutorAnalytics = pgTable("tutor_analytics", {
  id: serial("id").primaryKey(),
  tutorId: integer("tutor_id").notNull().references(() => tutors.id),
  date: timestamp("date").notNull(),
  totalSessions: integer("total_sessions").default(0),
  totalMessages: integer("total_messages").default(0),
  avgSessionDuration: decimal("avg_session_duration").default("0"),
  uniqueStudents: integer("unique_students").default(0),
  popularQuestions: jsonb("popular_questions"),
});


// Student course learning analytics
export const courseProgress = pgTable("course_progress", {
  id: serial("id").primaryKey(),
  studentId: varchar("student_id").notNull().references(() => users.id),
  courseId: varchar("course_id").notNull(),
  grade: integer("grade").notNull(),
  subject: varchar("subject").notNull(),
  lessonsStarted: integer("lessons_started").default(0).notNull(),
  lessonsCompleted: integer("lessons_completed").default(0).notNull(),
  totalLessons: integer("total_lessons").default(0).notNull(),
  quizzesTaken: integer("quizzes_taken").default(0).notNull(),
  quizAttempts: integer("quiz_attempts").default(0).notNull(),
  quizQuestions: integer("quiz_questions").default(0).notNull(),
  quizCorrect: integer("quiz_correct").default(0).notNull(),
  averageQuizScore: decimal("average_quiz_score").default("0").notNull(),
  timeSpentSeconds: integer("time_spent_seconds").default(0).notNull(),
  lastLessonId: varchar("last_lesson_id"),
  lastModuleId: varchar("last_module_id"),
  streakDays: integer("streak_days").default(0).notNull(),
  lastActivityAt: timestamp("last_activity_at").defaultNow(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("course_progress_student_idx").on(table.studentId),
  index("course_progress_course_idx").on(table.studentId, table.courseId),
]);

export const lessonProgress = pgTable("lesson_progress", {
  id: serial("id").primaryKey(),
  studentId: varchar("student_id").notNull().references(() => users.id),
  courseId: varchar("course_id").notNull(),
  moduleId: varchar("module_id").notNull(),
  lessonId: varchar("lesson_id").notNull(),
  status: varchar("status").default("started").notNull(),
  progressPercent: integer("progress_percent").default(0).notNull(),
  timeSpentSeconds: integer("time_spent_seconds").default(0).notNull(),
  openedCount: integer("opened_count").default(0).notNull(),
  completedAt: timestamp("completed_at"),
  lastOpenedAt: timestamp("last_opened_at").defaultNow(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("lesson_progress_student_course_idx").on(table.studentId, table.courseId),
  index("lesson_progress_lookup_idx").on(table.studentId, table.courseId, table.lessonId),
]);

export const courseQuizAttempts = pgTable("course_quiz_attempts", {
  id: serial("id").primaryKey(),
  studentId: varchar("student_id").notNull().references(() => users.id),
  courseId: varchar("course_id").notNull(),
  moduleId: varchar("module_id").notNull(),
  lessonId: varchar("lesson_id").notNull(),
  seed: integer("seed"),
  questionCount: integer("question_count").notNull(),
  correctCount: integer("correct_count").notNull(),
  scorePercent: integer("score_percent").notNull(),
  answers: jsonb("answers"),
  submittedAt: timestamp("submitted_at").defaultNow(),
}, (table) => [
  index("course_quiz_student_idx").on(table.studentId),
  index("course_quiz_course_idx").on(table.studentId, table.courseId),
]);

// Relations
export const usersRelations = relations(users, ({ many }) => ({
  tutors: many(tutors),
}));

export const tutorsRelations = relations(tutors, ({ one, many }) => ({
  creator: one(users, {
    fields: [tutors.creatorId],
    references: [users.id],
  }),
  content: many(tutorContent),
  sessions: many(chatSessions),
  analytics: many(tutorAnalytics),
}));

export const tutorContentRelations = relations(tutorContent, ({ one }) => ({
  tutor: one(tutors, {
    fields: [tutorContent.tutorId],
    references: [tutors.id],
  }),
}));

export const chatSessionsRelations = relations(chatSessions, ({ one, many }) => ({
  tutor: one(tutors, {
    fields: [chatSessions.tutorId],
    references: [tutors.id],
  }),
  messages: many(chatMessages),
}));

export const chatMessagesRelations = relations(chatMessages, ({ one }) => ({
  session: one(chatSessions, {
    fields: [chatMessages.sessionId],
    references: [chatSessions.id],
  }),
}));


export const chatAttachmentsRelations = relations(chatAttachments, ({ one }) => ({
  session: one(chatSessions, {
    fields: [chatAttachments.sessionId],
    references: [chatSessions.id],
  }),
}));

export const tutorAnalyticsRelations = relations(tutorAnalytics, ({ one }) => ({
  tutor: one(tutors, {
    fields: [tutorAnalytics.tutorId],
    references: [tutors.id],
  }),
}));

// Insert schemas
export const insertUserSchema = createInsertSchema(users).omit({
  createdAt: true,
  updatedAt: true,
});

// Authentication schemas
export const loginSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z.string().min(6, "Password must be at least 6 characters"),
});

export const signupSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z.string().min(6, "Password must be at least 6 characters"),
  firstName: z.string().min(1, "First name is required"),
  lastName: z.string().min(1, "Last name is required"),
});

export const insertTutorSchema = createInsertSchema(tutors).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertTutorContentSchema = createInsertSchema(tutorContent).omit({
  id: true,
  uploadedAt: true,
});

export const insertChatSessionSchema = createInsertSchema(chatSessions).omit({
  id: true,
  startedAt: true,
  lastActiveAt: true,
});

export const insertChatMessageSchema = createInsertSchema(chatMessages).omit({
  id: true,
  timestamp: true,
});

// Types
export type UpsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;
export type InsertTutor = z.infer<typeof insertTutorSchema>;
export type Tutor = typeof tutors.$inferSelect;
export type InsertTutorContent = z.infer<typeof insertTutorContentSchema>;
export type TutorContent = typeof tutorContent.$inferSelect;
export type InsertChatSession = z.infer<typeof insertChatSessionSchema>;
export type ChatSession = typeof chatSessions.$inferSelect;
export type InsertChatMessage = z.infer<typeof insertChatMessageSchema>;
export type ChatMessage = typeof chatMessages.$inferSelect;
export type ChatAttachment = typeof chatAttachments.$inferSelect;
export type TutorAnalytics = typeof tutorAnalytics.$inferSelect;
export type CourseProgress = typeof courseProgress.$inferSelect;
export type LessonProgress = typeof lessonProgress.$inferSelect;
export type CourseQuizAttempt = typeof courseQuizAttempts.$inferSelect;
