import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { jsPDF } from "jspdf";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Brain, Bot, BookOpen, CheckCircle2, Download, GraduationCap, Loader2, Sparkles, Target, Trophy, UploadCloud, ArrowLeft } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import type { CourseDefinition } from "@shared/course-types";
import type { Tutor } from "@shared/schema";

interface LessonResponse { course: CourseDefinition; module: CourseDefinition["modules"][number]; lesson: CourseDefinition["modules"][number]["lessons"][number]; content: string; }
interface QuizQuestion { question: string; options: string[]; correctAnswer: number; explanation: string; }
interface CourseProgressRow { courseId: string; lessonsStarted: number; lessonsCompleted: number; totalLessons: number; quizzesTaken: number; quizCorrect: number; quizQuestions: number; averageQuizScore: string; timeSpentSeconds: number; lastLessonId?: string | null; }
interface ProgressResponse { courses: CourseProgressRow[]; recentLessons: any[]; recentQuizzes: any[]; totals: { lessonsStarted: number; lessonsCompleted: number; quizzesTaken: number; quizCorrect: number; quizQuestions: number; timeSpentSeconds: number; }; }

function cleanMarkdown(text: string) {
  return text.replace(/^#{1,6}\s*/gm, "").replace(/\*\*(.*?)\*\*/g, "$1").replace(/\*(.*?)\*/g, "$1").replace(/`([^`]+)`/g, "$1");
}

export default function CoursesPage() {
  const { toast } = useToast();
  const [grade, setGrade] = useState("6");
  const [subject, setSubject] = useState<"AI & Machine Learning" | "Robotics">("AI & Machine Learning");
  const [selectedCourseId, setSelectedCourseId] = useState<string>();
  const [selectedModuleId, setSelectedModuleId] = useState<string>();
  const [selectedLessonId, setSelectedLessonId] = useState<string>();
  const [lesson, setLesson] = useState<LessonResponse | null>(null);
  const [quiz, setQuiz] = useState<QuizQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [quizBusy, setQuizBusy] = useState(false);
  const [uploadingTutor, setUploadingTutor] = useState<number | null>(null);
  const [lessonReadSeconds, setLessonReadSeconds] = useState(0);
  const [readProgress, setReadProgress] = useState(0);
  const readProgressRef = useRef(0);

  const { data: courses = [] } = useQuery<CourseDefinition[]>({ queryKey: ["/api/courses/catalog"] });
  const { data: tutors = [] } = useQuery<Tutor[]>({ queryKey: ["/api/tutors"] });
  const { data: progressData, refetch: refetchProgress } = useQuery<ProgressResponse>({ queryKey: ["/api/courses/progress"] });
  const selectedProgress = progressData?.courses.find(p => p.courseId === selectedCourseId);

  const filteredCourses = useMemo(() => courses.filter(c => c.grade === Number(grade) && c.subject === subject), [courses, grade, subject]);
  const selectedCourse = courses.find(c => c.id === selectedCourseId);
  const selectedModule = selectedCourse?.modules.find(m => m.id === selectedModuleId);

  const chooseCourse = (id: string) => {
    const course = courses.find(c => c.id === id);
    setSelectedCourseId(id); setSelectedModuleId(course?.modules[0]?.id); setSelectedLessonId(course?.modules[0]?.lessons[0]?.id); setLesson(null); setQuiz([]); setAnswers({}); setSubmitted(false); setLessonReadSeconds(0); setReadProgress(0);
  };

  const loadLesson = async () => {
    if (!selectedCourseId || !selectedModuleId || !selectedLessonId) return;
    setBusy(true); setQuiz([]); setAnswers({}); setSubmitted(false);
    try {
      const res = await apiRequest("POST", "/api/courses/lesson", { courseId: selectedCourseId, moduleId: selectedModuleId, lessonId: selectedLessonId, seed: Math.floor(Math.random() * 1e9) });
      const data = await res.json();
      setLesson(data);
      setLessonReadSeconds(0); setReadProgress(0);
      await apiRequest("POST", "/api/courses/progress/lesson", { courseId: data.course.id, moduleId: data.module.id, lessonId: data.lesson.id, grade: data.course.grade, subject: data.course.subject, totalLessons: data.course.modules.reduce((n: number, m: any) => n + m.lessons.length, 0), progressPercent: 5, completed: false });
      refetchProgress();
    } catch (e: any) { toast({ title: "Lesson generation failed", description: e.message, variant: "destructive" }); }
    finally { setBusy(false); }
  };

  useEffect(() => {
    if (!lesson) return;
    const interval = window.setInterval(async () => {
      setLessonReadSeconds(v => v + 30);
      try {
        await apiRequest("POST", "/api/courses/progress/lesson", {
          courseId: lesson.course.id, moduleId: lesson.module.id, lessonId: lesson.lesson.id,
          grade: lesson.course.grade, subject: lesson.course.subject,
          totalLessons: lesson.course.modules.reduce((n, m) => n + m.lessons.length, 0),
          progressPercent: readProgressRef.current, timeSpentSeconds: 30, completed: readProgressRef.current >= 95,
        });
        refetchProgress();
      } catch {}
    }, 30000);
    return () => window.clearInterval(interval);
  }, [lesson?.lesson.id, refetchProgress]);

  useEffect(() => {
    if (!lesson) return;
    const onScroll = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const pct = max > 0 ? Math.round((window.scrollY / max) * 100) : 100;
      const next = Math.max(0, Math.min(100, pct)); setReadProgress(next); readProgressRef.current = next;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, [lesson?.lesson.id]);

  const markLessonComplete = async () => {
    if (!lesson) return;
    try {
      await apiRequest("POST", "/api/courses/progress/lesson", {
        courseId: lesson.course.id, moduleId: lesson.module.id, lessonId: lesson.lesson.id,
        grade: lesson.course.grade, subject: lesson.course.subject,
        totalLessons: lesson.course.modules.reduce((n, m) => n + m.lessons.length, 0),
        progressPercent: 100, timeSpentSeconds: 0, completed: true,
      });
      setReadProgress(100); refetchProgress();
      toast({ title: "Lesson completed", description: "Your course progress and learning analytics have been updated." });
    } catch (e: any) { toast({ title: "Could not save progress", description: e.message, variant: "destructive" }); }
  };

  const generateQuiz = async () => {
    if (!lesson) return;
    setQuizBusy(true); setSubmitted(false); setAnswers({});
    try {
      const res = await apiRequest("POST", "/api/courses/quiz", { courseId: lesson.course.id, moduleId: lesson.module.id, lessonId: lesson.lesson.id, lessonContent: lesson.content, count: 10, seed: Math.floor(Math.random() * 1e9) });
      const data = await res.json(); setQuiz(data.questions || []);
    } catch (e: any) { toast({ title: "Quiz generation failed", description: e.message, variant: "destructive" }); }
    finally { setQuizBusy(false); }
  };

  const score = quiz.reduce((total, q, i) => total + (answers[i] === q.correctAnswer ? 1 : 0), 0);

  const downloadEbook = () => {
    if (!lesson) return;
    const doc = new jsPDF({ unit: "pt", format: "a4" });
    const margin = 48, width = 595 - margin * 2;
    let y = 58;
    doc.setFontSize(20); doc.text(lesson.lesson.title, margin, y); y += 30;
    doc.setFontSize(11); doc.text(`${lesson.course.title} • ${lesson.module.title}`, margin, y); y += 24;
    doc.setFontSize(10);
    const lines = doc.splitTextToSize(cleanMarkdown(lesson.content), width);
    for (const line of lines) { if (y > 770) { doc.addPage(); y = 58; } doc.text(line, margin, y); y += 14; }
    doc.save(`${lesson.course.id}-${lesson.lesson.id}.pdf`);
  };

  const attachToTutor = async (tutorId: number) => {
    if (!lesson) return;
    setUploadingTutor(tutorId);
    try {
      const blob = new Blob([lesson.content], { type: "text/plain" });
      const file = new File([blob], `${lesson.course.title} - ${lesson.lesson.title}.txt`, { type: "text/plain" });
      const form = new FormData(); form.append("file", file);
      const res = await fetch(`/api/tutors/${tutorId}/content`, { method: "POST", body: form, credentials: "include" });
      if (!res.ok) throw new Error((await res.json()).message || "Upload failed");
      toast({ title: "Lesson attached to tutor", description: "The tutor can now use this lesson as source material." });
    } catch (e: any) { toast({ title: "Could not attach lesson", description: e.message, variant: "destructive" }); }
    finally { setUploadingTutor(null); }
  };

  return <div className="min-h-screen overflow-x-hidden bg-gradient-to-br from-slate-50 via-white to-indigo-50 p-3 dark:from-slate-950 dark:via-slate-900 dark:to-indigo-950 sm:p-6">
    <div className="mx-auto w-full max-w-7xl space-y-4 sm:space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href="/"><Button variant="ghost"><ArrowLeft className="mr-2 h-4 w-4"/>Dashboard</Button></Link>
        <Badge variant="secondary"><Sparkles className="mr-1 h-3 w-3"/>AI-powered curriculum</Badge>
      </div>
      <header className="rounded-2xl bg-gradient-to-r from-indigo-600 via-purple-600 to-cyan-600 p-5 text-white shadow-xl sm:rounded-3xl sm:p-8">
        <div className="max-w-4xl"><div className="flex items-center gap-3 mb-4"><GraduationCap/><span className="font-semibold">Class 6–12 Learning Library</span></div><h1 className="text-2xl font-black leading-tight mb-3 sm:text-4xl">AI, Machine Learning & Robotics</h1><p className="text-sm leading-6 text-white/85 sm:text-lg">Long-form, progressive courses designed like textbooks: concepts, examples, practical work, projects, revision and AI-generated assessment.</p></div>
      </header>

      {progressData && <Card><CardHeader><CardTitle>Learning analytics</CardTitle><CardDescription>Your course activity is tracked from reading, lesson completion and quiz performance.</CardDescription></CardHeader><CardContent><div className="grid grid-cols-2 md:grid-cols-5 gap-4"><div><div className="text-2xl font-bold">{progressData.totals.lessonsCompleted}</div><div className="text-sm text-muted-foreground">Lessons completed</div></div><div><div className="text-2xl font-bold">{progressData.totals.quizzesTaken}</div><div className="text-sm text-muted-foreground">Quizzes taken</div></div><div><div className="text-2xl font-bold">{progressData.totals.quizQuestions ? Math.round(progressData.totals.quizCorrect / progressData.totals.quizQuestions * 100) : 0}%</div><div className="text-sm text-muted-foreground">Quiz accuracy</div></div><div><div className="text-2xl font-bold">{Math.round(progressData.totals.timeSpentSeconds / 60)}m</div><div className="text-sm text-muted-foreground">Study time</div></div><div><div className="text-2xl font-bold">{progressData.courses.length}</div><div className="text-sm text-muted-foreground">Courses started</div></div></div></CardContent></Card>}

      <div className="grid min-w-0 gap-4 lg:grid-cols-[320px_minmax(0,1fr)] lg:gap-6">
        <Card className="h-fit lg:sticky lg:top-6"><CardHeader><CardTitle>Choose your path</CardTitle><CardDescription>Each class increases in depth and technical difficulty.</CardDescription></CardHeader><CardContent className="space-y-5">
          <div><label className="text-sm font-medium mb-2 block">Class</label><Select value={grade} onValueChange={v => { setGrade(v); setSelectedCourseId(undefined); setLesson(null); }}><SelectTrigger><SelectValue/></SelectTrigger><SelectContent>{[6,7,8,9,10,11,12].map(g=><SelectItem key={g} value={String(g)}>Class {g}</SelectItem>)}</SelectContent></Select></div>
          <div><label className="text-sm font-medium mb-2 block">Course</label><Select value={subject} onValueChange={v => { setSubject(v as any); setSelectedCourseId(undefined); setLesson(null); }}><SelectTrigger><SelectValue/></SelectTrigger><SelectContent><SelectItem value="AI & Machine Learning"><Brain className="inline h-4 w-4 mr-2"/>AI & Machine Learning</SelectItem><SelectItem value="Robotics"><Bot className="inline h-4 w-4 mr-2"/>Robotics</SelectItem></SelectContent></Select></div>
          <div className="rounded-xl bg-muted p-4 text-sm"><strong>Built for depth</strong><p className="text-muted-foreground mt-1">Every course has 10 units and 6 lesson stages per unit: deep concepts, guided practice, labs, real-world applications, mastery checks and capstones. Your reading, completion and quiz performance are recorded in learning analytics.</p></div>
        </CardContent></Card>

        <main className="space-y-6">
          {!selectedCourseId && <div className="grid min-w-0 gap-4 sm:grid-cols-2 sm:gap-5">{filteredCourses.map(course=><Card key={course.id} className="hover:shadow-xl transition-shadow"><CardHeader><div className="flex justify-between gap-3"><div className="p-3 rounded-xl bg-indigo-100 dark:bg-indigo-900/30"><Brain className="h-6 w-6 text-indigo-600"/></div><Badge>{course.level}</Badge></div><CardTitle className="mt-4">{course.title}</CardTitle><CardDescription>{course.description}</CardDescription></CardHeader><CardContent><div className="flex items-center justify-between text-sm text-muted-foreground mb-4"><span>{course.modules.length} units</span><span>{course.modules.reduce((n,m)=>n+m.lessons.length,0)} lessons</span></div><Button className="w-full" onClick={()=>chooseCourse(course.id)}>Open Course <BookOpen className="ml-2 h-4 w-4"/></Button></CardContent></Card>)}</div>}

          {selectedCourse && <>
            <Card><CardHeader><div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between"><div><Badge>{selectedCourse.subject}</Badge><CardTitle className="mt-2 break-words text-xl sm:text-2xl">{selectedCourse.title}</CardTitle><CardDescription>{selectedCourse.description}</CardDescription></div><Button variant="outline" onClick={()=>{setSelectedCourseId(undefined);setLesson(null)}}>Change course</Button></div></CardHeader><CardContent>{selectedProgress && <div className="mb-5 rounded-xl border bg-muted/40 p-4"><div className="flex items-center justify-between mb-2"><span className="font-medium">Your course progress</span><span className="font-semibold">{selectedProgress.totalLessons ? Math.round(selectedProgress.lessonsCompleted / selectedProgress.totalLessons * 100) : 0}%</span></div><Progress value={selectedProgress.totalLessons ? selectedProgress.lessonsCompleted / selectedProgress.totalLessons * 100 : 0}/><div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-4 text-sm"><div><div className="font-semibold">{selectedProgress.lessonsCompleted}/{selectedProgress.totalLessons}</div><div className="text-muted-foreground">Lessons</div></div><div><div className="font-semibold">{selectedProgress.quizzesTaken}</div><div className="text-muted-foreground">Quizzes</div></div><div><div className="font-semibold">{Math.round(Number(selectedProgress.averageQuizScore || 0))}%</div><div className="text-muted-foreground">Quiz accuracy</div></div><div><div className="font-semibold">{Math.round(selectedProgress.timeSpentSeconds / 60)}m</div><div className="text-muted-foreground">Study time</div></div></div></div>}<div className="grid min-w-0 gap-3 sm:grid-cols-2">{selectedCourse.modules.map((m,i)=><button key={m.id} onClick={()=>{setSelectedModuleId(m.id);setSelectedLessonId(m.lessons[0].id);setLesson(null)}} className={`text-left p-4 rounded-xl border transition ${selectedModuleId===m.id?'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40':'hover:border-indigo-300'}`}><div className="text-xs text-muted-foreground mb-1">Unit {i+1}</div><div className="font-semibold">{m.title}</div><div className="text-xs text-muted-foreground mt-1">4 lesson stages</div></button>)}</div></CardContent></Card>

            {selectedModule && <Card><CardHeader><CardTitle>{selectedModule.title}</CardTitle><CardDescription>Choose a lesson stage. Each lesson is written at the selected class level.</CardDescription></CardHeader><CardContent><div className="grid min-w-0 gap-3 sm:grid-cols-2">{selectedModule.lessons.map((l,i)=><button key={l.id} onClick={()=>setSelectedLessonId(l.id)} className={`text-left p-4 rounded-xl border ${selectedLessonId===l.id?'border-purple-500 bg-purple-50 dark:bg-purple-950/40':''}`}><div className="text-xs text-muted-foreground">Lesson {i+1}</div><div className="font-medium">{l.title}</div></button>)}</div><Button className="mt-4" onClick={loadLesson} disabled={busy}>{busy?<><Loader2 className="mr-2 h-4 w-4 animate-spin"/>Writing chapter...</>:<>Open detailed lesson <BookOpen className="ml-2 h-4 w-4"/></>}</Button></CardContent></Card>}

            {lesson && <Card><CardHeader><div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between"><div><Badge>{lesson.course.subject} • Class {lesson.course.grade}</Badge><CardTitle className="mt-2 break-words text-xl sm:text-2xl">{lesson.lesson.title}</CardTitle><CardDescription>{lesson.module.title}</CardDescription></div><div className="flex gap-2"><Button variant="outline" onClick={downloadEbook}><Download className="mr-2 h-4 w-4"/>Download ebook</Button></div></div></CardHeader><CardContent><article className="prose prose-slate dark:prose-invert max-w-none whitespace-pre-wrap leading-7">{lesson.content}</article><div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t pt-4"><div className="text-sm text-muted-foreground">Reading progress: {readProgress}% • Study time: {Math.floor(lessonReadSeconds/60)}m {lessonReadSeconds%60}s</div><Button onClick={markLessonComplete} disabled={selectedProgress?.lastLessonId === lesson.lesson.id && selectedProgress?.lessonsCompleted === selectedProgress?.totalLessons}><CheckCircle2 className="mr-2 h-4 w-4"/>Mark lesson complete</Button></div></CardContent></Card>}

            {lesson && <Card><CardHeader><div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div><CardTitle className="flex items-center gap-2"><Target className="h-5 w-5"/>Adaptive quiz</CardTitle><CardDescription>A fresh question set is generated each time you start a quiz.</CardDescription></div><Button onClick={generateQuiz} disabled={quizBusy}>{quizBusy?<><Loader2 className="mr-2 h-4 w-4 animate-spin"/>Generating...</>:<><Sparkles className="mr-2 h-4 w-4"/>New quiz</>}</Button></div></CardHeader><CardContent>
              {quiz.length===0 ? <div className="text-center py-8 text-muted-foreground">Generate a quiz after studying this lesson.</div> : <div className="space-y-6">{quiz.map((q,i)=><div key={i} className="rounded-xl border p-5"><div className="font-semibold mb-3">{i+1}. {q.question}</div><div className="grid gap-2">{q.options.map((option,j)=><button key={j} disabled={submitted} onClick={()=>setAnswers(a=>({...a,[i]:j}))} className={`text-left rounded-lg border p-3 ${answers[i]===j?'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40':''} ${submitted&&j===q.correctAnswer?'border-green-500 bg-green-50 dark:bg-green-950/30':''} ${submitted&&answers[i]===j&&j!==q.correctAnswer?'border-red-500 bg-red-50 dark:bg-red-950/30':''}`}>{String.fromCharCode(65+j)}. {option}</button>)}</div>{submitted&&<div className="mt-3 rounded-lg bg-muted p-3 text-sm"><strong>{answers[i]===q.correctAnswer?'Correct':'Not quite'}.</strong> {q.explanation}</div>}</div>)}<div className="flex flex-wrap items-center gap-3"><Button disabled={Object.keys(answers).length!==quiz.length||submitted} onClick={async ()=>{ setSubmitted(true); try { await apiRequest("POST", "/api/courses/progress/quiz", { courseId: lesson.course.id, moduleId: lesson.module.id, lessonId: lesson.lesson.id, grade: lesson.course.grade, subject: lesson.course.subject, totalLessons: lesson.course.modules.reduce((n,m)=>n+m.lessons.length,0), seed: Date.now(), questionCount: quiz.length, correctCount: score, answers }); await refetchProgress(); } catch (e:any) { toast({ title: "Quiz score could not be saved", description: e.message, variant: "destructive" }); } }}><Trophy className="mr-2 h-4 w-4"/>Submit quiz</Button>{submitted&&<Badge className="text-base px-3 py-2">Score: {score}/{quiz.length} ({Math.round(score/quiz.length*100)}%)</Badge>}{submitted&&<Button variant="outline" onClick={generateQuiz}>Try a new version</Button>}</div></div>}
            </CardContent></Card>}

            {lesson && tutors.length>0 && <Card><CardHeader><CardTitle className="flex items-center gap-2"><UploadCloud className="h-5 w-5"/>Use this lesson with a tutor</CardTitle><CardDescription>Attach the generated lesson as tutor source material, or download the PDF and upload it manually.</CardDescription></CardHeader><CardContent><div className="flex flex-wrap gap-2">{tutors.map(t=><Button key={t.id} variant="outline" disabled={uploadingTutor===t.id} onClick={()=>attachToTutor(t.id)}>{uploadingTutor===t.id?<Loader2 className="mr-2 h-4 w-4 animate-spin"/>:<Bot className="mr-2 h-4 w-4"/>}{t.name} ({t.subject})</Button>)}</div></CardContent></Card>}
          </>}
        </main>
      </div>
    </div>
  </div>;
}
