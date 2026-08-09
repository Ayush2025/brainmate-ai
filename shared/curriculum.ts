const AI_MODULES: Record<number, string[]> = {
  6: ["AI Around Us", "Thinking Like a Computer", "Data and Information", "Patterns and Rules", "Algorithms Without Fear", "Creative Coding", "Smart Machines and Robots", "How Machines Learn", "AI Safety and Digital Responsibility", "Build Your First AI Idea"],
  7: ["AI Foundations", "Python for Young Inventors", "Variables and Decisions", "Loops and Functions", "Working With Data", "Machine Learning Made Simple", "Computer Vision", "Language and Chatbots", "Robotics and Intelligent Machines", "AI Mini Capstone"],
  8: ["Python and Computational Thinking", "Data Collection and Cleaning", "Statistics for AI", "Machine Learning Concepts", "Classification and Prediction", "Computer Vision Projects", "Natural Language and Speech", "Robotics Programming", "AI Ethics and Bias", "Build an Intelligent Application"],
  9: ["Python for AI", "Math for Machine Learning", "Probability and Statistics", "Data Preprocessing", "Regression", "Classification", "Clustering and Recommendation", "Neural Networks", "Computer Vision and NLP", "AI + Robotics Project"],
  10: ["AI Engineering Foundations", "Python and Scientific Computing", "Linear Algebra for AI", "Probability and Statistics", "Feature Engineering", "Classical Machine Learning", "Neural Networks and Deep Learning", "Computer Vision", "NLP and Generative AI", "Responsible AI Capstone"],
  11: ["AI and ML Foundations", "Python Data Science Stack", "Linear Algebra", "Calculus and Optimization", "Probability and Statistics", "Supervised Learning", "Unsupervised Learning", "Deep Learning", "Computer Vision and NLP", "AI Systems and Robotics Capstone"],
  12: ["Advanced Machine Learning", "Data Engineering for AI", "Optimization and Model Evaluation", "Ensemble Learning", "Deep Neural Networks", "Computer Vision", "NLP and Generative AI", "Reinforcement Learning", "AI Deployment and MLOps", "Research-Grade AI Capstone"],
};

const ROBOTICS_MODULES: Record<number, string[]> = {
  6: ["What Is a Robot?", "Robot Parts", "Movement and Mechanisms", "Sensors", "Motors and Actuators", "Simple Circuits", "Robot Programming Ideas", "Autonomous Robots", "Robot Safety", "Design Your First Robot"],
  7: ["Robotics Foundations", "Mechanical Structures", "Electricity and Circuits", "Motors and Motor Drivers", "Sensors and Input", "Microcontrollers", "Block-Based Robot Programming", "Line Following", "Obstacle Avoidance", "Build a Smart Rover"],
  8: ["Robotics Engineering", "Mechanical Design", "Electronics and Power", "Arduino Fundamentals", "Sensors and Calibration", "Motor Control", "Programming Robot Behavior", "Line and Maze Robots", "Wireless Robotics", "Robotics Challenge Project"],
  9: ["Robot Engineering Principles", "CAD and Mechanical Design", "Embedded Systems", "Arduino and C/C++", "Sensor Fusion Basics", "PID Control", "Mobile Robot Navigation", "Robotic Arms", "Computer Vision for Robots", "Autonomous Rover Project"],
  10: ["Robotics Systems Engineering", "Mechanisms and Kinematics", "Electronics Design", "Embedded Programming", "Sensors and State Estimation", "Control Systems", "Mobile Robot Localization", "Robot Arms and End Effectors", "Vision-Guided Robotics", "Integrated Robotics Capstone"],
  11: ["Advanced Robotics", "Robot Mathematics", "Forward and Inverse Kinematics", "Dynamics", "Embedded and Real-Time Systems", "Feedback Control", "Localization and Mapping", "ROS Concepts", "Robot Perception", "Autonomous Robot Project"],
  12: ["Robotics Architecture", "Advanced Kinematics", "Robot Dynamics", "Control Theory", "ROS 2 and Robot Software", "SLAM and Navigation", "Computer Vision for Robotics", "Manipulation and Planning", "Human-Robot Interaction", "Research Robotics Capstone"],
};

const LESSON_SUFFIXES = [
  "Core concepts, intuition and vocabulary",
  "Deep dive, worked examples and guided practice",
  "Hands-on lab, experiment or coding studio",
  "Applied problem solving and real-world case study",
  "Assessment, misconceptions, revision and mastery check",
  "Capstone challenge, project design and reflection",
];

export interface CourseModule {
  id: string;
  title: string;
  lessons: { id: string; title: string }[];
}

export interface CourseDefinition {
  id: string;
  grade: number;
  subject: "AI & Machine Learning" | "Robotics";
  title: string;
  description: string;
  level: string;
  modules: CourseModule[];
}

function makeCourse(grade: number, subject: CourseDefinition["subject"], modules: string[]): CourseDefinition {
  const slug = subject === "Robotics" ? "robotics" : "ai-ml";
  return {
    id: `class-${grade}-${slug}`,
    grade,
    subject,
    title: `${subject} — Class ${grade}`,
    description: `A deep, progressive ${subject} course for Class ${grade}. Every unit combines explanation, examples, practical work, reflection, assessment and a project so students learn by understanding and building.`,
    level: grade <= 7 ? "Foundation" : grade <= 9 ? "Intermediate" : grade <= 10 ? "Advanced School" : "Pre-University / Research Preparation",
    modules: modules.map((title, moduleIndex) => ({
      id: `${slug}-${grade}-m${moduleIndex + 1}`,
      title,
      lessons: LESSON_SUFFIXES.map((suffix, lessonIndex) => ({
        id: `${slug}-${grade}-m${moduleIndex + 1}-l${lessonIndex + 1}`,
        title: `${title}: ${suffix}`,
      })),
    })),
  };
}

export const COURSE_CATALOG: CourseDefinition[] = Object.entries(AI_MODULES).flatMap(([grade, modules]) => [
  makeCourse(Number(grade), "AI & Machine Learning", modules),
  makeCourse(Number(grade), "Robotics", ROBOTICS_MODULES[Number(grade)]),
]);

export function getCourse(courseId: string) {
  return COURSE_CATALOG.find((course) => course.id === courseId);
}
