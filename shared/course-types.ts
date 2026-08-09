export interface CourseDefinition {
  id: string;
  grade: number;
  subject: "AI & Machine Learning" | "Robotics";
  title: string;
  description: string;
  level: string;
  modules: Array<{
    id: string;
    title: string;
    lessons: Array<{ id: string; title: string }>;
  }>;
}
