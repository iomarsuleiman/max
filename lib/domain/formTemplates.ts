import type { GalleryChart, GalleryNode, GalleryTemplate } from "./gallery";

/*
 * Built-in form and dashboard templates. Each form installs as a draft (review it, then publish)
 * with its own response database; the results page next to it charts that database live.
 */

const results = (source: string, charts: GalleryChart[], note = "These charts update as responses arrive. Change any chart from its settings button (top right of each chart)."): GalleryNode => ({
  title: "Results",
  icon: "lucide:chart-column",
  markdown: note,
  charts,
});

const perDay = (source: string): GalleryChart => ({ title: "Responses per day", source, chart: "line", groupBy: "Submitted", dateBucket: "day" });
const total = (source: string, title = "Responses"): GalleryChart => ({ title, source, chart: "number" });

export const FORM_TEMPLATES: GalleryTemplate[] = [
  {
    key: "feedback-survey",
    name: "Customer feedback survey",
    description: "Satisfaction, NPS and open feedback, with a live results dashboard.",
    icon: "lucide:message-square-heart",
    category: "Forms",
    root: {
      title: "Customer Feedback Survey",
      icon: "lucide:message-square-heart",
      markdown: "Publish the form, share its link, and watch the results fill in. Every response is also a row in the response database inside the form.",
      children: [
        {
          title: "Feedback form",
          icon: "lucide:clipboard-pen-line",
          key: "form",
          form: {
            description: "Thanks for taking two minutes to tell us how we're doing.",
            settings: { confirmation: "Thank you! Your feedback goes straight to the team." },
            questions: [
              { type: "rating", title: "Overall, how satisfied are you?", required: true, scale: { min: 1, max: 5 } },
              { type: "scale", title: "How likely are you to recommend us to a friend?", required: true, scale: { min: 0, max: 10, minLabel: "Not likely", maxLabel: "Very likely" } },
              { type: "single_choice", title: "How long have you used the product?", options: ["Less than a month", "1–6 months", "6–12 months", "More than a year"] },
              { type: "multiple_choice", title: "What do you use most?", options: ["Notes", "Databases", "Sharing", "Templates", "Search"], allowOther: true },
              { type: "long_text", title: "What's one thing we could do better?" },
              { type: "email", title: "Email (if you'd like a reply)" },
            ],
          },
        },
        results("form", [
          total("form"),
          { title: "Average satisfaction", source: "form", chart: "number", aggregate: "average", valueProperty: "Overall, how satisfied are you?" },
          { title: "Satisfaction", source: "form", chart: "bar", groupBy: "Overall, how satisfied are you?", hideEmpty: true },
          { title: "Most used", source: "form", chart: "horizontal_bar", groupBy: "What do you use most?", hideEmpty: true },
          { title: "Tenure", source: "form", chart: "donut", groupBy: "How long have you used the product?", hideEmpty: true },
          perDay("form"),
        ]),
      ],
    },
  },
  {
    key: "bug-report-form",
    name: "Bug report form",
    description: "Collect reproducible bug reports with severity, steps and environment.",
    icon: "lucide:bug",
    category: "Forms",
    root: {
      title: "Bug Reports",
      icon: "lucide:bug",
      children: [
        {
          title: "Report a bug",
          icon: "lucide:bug",
          key: "form",
          form: {
            description: "Tell us what went wrong. The more precise the steps, the faster we can fix it.",
            questions: [
              { type: "short_text", title: "Summary", required: true, validation: { maxLength: 120 } },
              { type: "dropdown", title: "Severity", required: true, options: ["Blocker", "Major", "Minor", "Cosmetic"] },
              { type: "dropdown", title: "Area", options: ["Editor", "Databases", "Sharing", "Search", "Mobile", "Other"] },
              { type: "long_text", title: "Steps to reproduce", required: true, description: "Numbered steps, starting from a fresh page." },
              { type: "long_text", title: "What did you expect?" },
              { type: "long_text", title: "What happened instead?", required: true },
              { type: "url", title: "Link to the page or a screenshot" },
              { type: "single_choice", title: "Browser", options: ["Chrome", "Safari", "Firefox", "Edge"], allowOther: true },
              { type: "email", title: "Your email" },
            ],
          },
        },
        results("form", [
          total("form", "Reports"),
          { title: "By severity", source: "form", chart: "donut", groupBy: "Severity", hideEmpty: true },
          { title: "By area", source: "form", chart: "horizontal_bar", groupBy: "Area", hideEmpty: true },
          { title: "Reports per week", source: "form", chart: "stacked_bar", groupBy: "Submitted", dateBucket: "week", seriesBy: "Severity" },
        ]),
      ],
    },
  },
  {
    key: "event-registration",
    name: "Event registration",
    description: "Registrations with ticket types, dietary needs and a capacity limit.",
    icon: "lucide:ticket",
    category: "Forms",
    root: {
      title: "Event Registration",
      icon: "lucide:ticket",
      markdown: "Set a response limit in the form's Settings to cap attendance; the form closes itself when it's full.",
      children: [
        {
          title: "Registration form",
          icon: "lucide:ticket",
          key: "form",
          form: {
            description: "Save your seat. You'll get the details by email a week before the event.",
            settings: { responseLimit: 200, confirmation: "You're registered! See you there." },
            questions: [
              { type: "short_text", title: "Full name", required: true },
              { type: "email", title: "Email", required: true },
              { type: "short_text", title: "Company or school" },
              { type: "single_choice", title: "Ticket", required: true, options: ["General admission", "Student", "Speaker", "Volunteer"] },
              { type: "multiple_choice", title: "Sessions you plan to attend", options: ["Morning keynote", "Workshops", "Panel", "Evening social"] },
              { type: "multiple_choice", title: "Dietary needs", options: ["Vegetarian", "Vegan", "Gluten-free", "Halal", "Kosher"], allowOther: true },
              { type: "true_false", title: "May we include your name on the attendee list?" },
            ],
          },
        },
        results("form", [
          total("form", "Registrations"),
          { title: "Tickets", source: "form", chart: "donut", groupBy: "Ticket", hideEmpty: true },
          { title: "Sessions", source: "form", chart: "bar", groupBy: "Sessions you plan to attend", hideEmpty: true },
          { title: "Dietary needs", source: "form", chart: "horizontal_bar", groupBy: "Dietary needs", hideEmpty: true },
          { title: "Registrations over time", source: "form", chart: "area", groupBy: "Submitted", dateBucket: "day" },
        ]),
      ],
    },
  },
  {
    key: "job-application",
    name: "Job application",
    description: "Applications that branch into role-specific questions, with a hiring pipeline.",
    icon: "lucide:briefcase",
    category: "Forms",
    root: {
      title: "Job Applications",
      icon: "lucide:briefcase",
      markdown: "The form asks role-specific questions: the answer to “Which role are you applying for?” decides which section comes next.",
      children: [
        {
          title: "Application form",
          icon: "lucide:briefcase",
          key: "form",
          form: {
            description: "We read every application. It takes about ten minutes.",
            settings: { mode: "classic", confirmation: "Thanks for applying! We'll be in touch within two weeks." },
            questions: [
              { type: "short_text", title: "Full name", required: true },
              { type: "email", title: "Email", required: true },
              { type: "phone", title: "Phone" },
              { type: "url", title: "LinkedIn or portfolio" },
              { type: "single_choice", title: "Which role are you applying for?", required: true, options: [{ label: "Engineering", goTo: "eng" }, { label: "Design", goTo: "design" }, { label: "Operations", goTo: "final" }] },
              { key: "eng", type: "section", title: "Engineering", description: "A few questions about how you build software.", next: "final" },
              { type: "multiple_choice", title: "Languages you're comfortable with", options: ["TypeScript", "Python", "Go", "Rust", "Swift"], allowOther: true },
              { type: "long_text", title: "Tell us about a hard bug you fixed." },
              { key: "design", type: "section", title: "Design", description: "A few questions about your design practice.", next: "final" },
              { type: "url", title: "Portfolio link", required: true },
              { type: "long_text", title: "Walk us through one project you're proud of." },
              { key: "final", type: "section", title: "Last step" },
              { type: "number", title: "Years of experience", validation: { min: 0, max: 60, integer: true } },
              { type: "date", title: "Earliest start date" },
              { type: "single_choice", title: "How did you hear about us?", options: ["Job board", "Referral", "Social media", "Event"], allowOther: true },
            ],
          },
        },
        results("form", [
          total("form", "Applications"),
          { title: "By role", source: "form", chart: "donut", groupBy: "Which role are you applying for?", hideEmpty: true },
          { title: "Average experience", source: "form", chart: "number", aggregate: "average", valueProperty: "Years of experience" },
          { title: "Sources", source: "form", chart: "horizontal_bar", groupBy: "How did you hear about us?", hideEmpty: true },
        ]),
      ],
    },
  },
  {
    key: "client-intake",
    name: "Client intake",
    description: "Qualify new clients: needs, budget and timeline in one short form.",
    icon: "lucide:inbox",
    category: "Forms",
    root: {
      title: "Client Intake",
      icon: "lucide:inbox",
      children: [
        {
          title: "Intake form",
          icon: "lucide:inbox",
          key: "form",
          form: {
            description: "Tell us about your project and we'll get back to you within one business day.",
            questions: [
              { type: "short_text", title: "Name", required: true },
              { type: "email", title: "Email", required: true },
              { type: "short_text", title: "Organization" },
              { type: "multiple_choice", title: "What do you need help with?", required: true, options: ["Strategy", "Design", "Development", "Content", "Training"], allowOther: true },
              { type: "dropdown", title: "Budget", options: ["Under $5k", "$5k–$20k", "$20k–$50k", "Over $50k"] },
              { type: "date", title: "Ideal start date" },
              { type: "long_text", title: "Describe the project", required: true },
            ],
          },
        },
        results("form", [
          total("form", "Inquiries"),
          { title: "Needs", source: "form", chart: "bar", groupBy: "What do you need help with?", hideEmpty: true },
          { title: "Budgets", source: "form", chart: "donut", groupBy: "Budget", hideEmpty: true },
          perDay("form"),
        ]),
      ],
    },
  },
  {
    key: "research-survey",
    name: "Research survey",
    description: "A Likert-grid study with demographics and a consent gate.",
    icon: "lucide:flask-conical",
    category: "Forms",
    root: {
      title: "Research Survey",
      icon: "lucide:flask-conical",
      children: [
        {
          title: "Study questionnaire",
          icon: "lucide:flask-conical",
          key: "form",
          form: {
            description: "This anonymous survey takes about five minutes. You can stop at any time.",
            settings: { mode: "focus" },
            questions: [
              { type: "single_choice", title: "Do you agree to take part in this study?", required: true, options: [{ label: "Yes, I agree", goTo: "study" }, { label: "No", goTo: "submit" }] },
              { key: "study", type: "section", title: "About you" },
              { type: "dropdown", title: "Age range", options: ["18–24", "25–34", "35–44", "45–54", "55+"] },
              { type: "single_choice", title: "How often do you take notes?", options: ["Daily", "Weekly", "Monthly", "Rarely"] },
              { type: "grid", title: "How much do you agree?", rows: ["Taking notes helps me remember", "I can find old notes quickly", "I share notes with others"], columns: ["Strongly disagree", "Disagree", "Neutral", "Agree", "Strongly agree"] },
              { type: "scale", title: "How organized do your notes feel?", scale: { min: 1, max: 7, minLabel: "Chaotic", maxLabel: "Very organized" } },
              { type: "long_text", title: "Anything else you'd like to add?" },
            ],
          },
        },
        results("form", [
          total("form", "Participants"),
          { title: "Age range", source: "form", chart: "bar", groupBy: "Age range", hideEmpty: true },
          { title: "Note-taking frequency", source: "form", chart: "donut", groupBy: "How often do you take notes?", hideEmpty: true },
          { title: "Organization score", source: "form", chart: "bar", groupBy: "How organized do your notes feel?", hideEmpty: true },
        ]),
      ],
    },
  },
  {
    key: "onboarding-form",
    name: "Employee onboarding",
    description: "New-hire details, equipment and access requests before day one.",
    icon: "lucide:user-plus",
    category: "Forms",
    root: {
      title: "Employee Onboarding",
      icon: "lucide:user-plus",
      children: [
        {
          title: "New hire form",
          icon: "lucide:user-plus",
          key: "form",
          form: {
            description: "Welcome aboard! Fill this in so everything is ready on your first day.",
            settings: { access: "signed_in", onePerPerson: true },
            questions: [
              { type: "short_text", title: "Preferred name", required: true },
              { type: "date", title: "Start date", required: true },
              { type: "dropdown", title: "Team", required: true, options: ["Engineering", "Design", "Sales", "Support", "Operations"] },
              { type: "single_choice", title: "Laptop", options: ["MacBook Pro 14”", "MacBook Air", "Windows laptop"] },
              { type: "multiple_choice", title: "Tools you need access to", options: ["Email", "Calendar", "Max workspace", "Code repository", "Design files"] },
              { type: "short_text", title: "T-shirt size" },
              { type: "long_text", title: "Anything we should know (accessibility, schedule)?" },
            ],
          },
        },
        results("form", [
          total("form", "New hires"),
          { title: "By team", source: "form", chart: "bar", groupBy: "Team", hideEmpty: true },
          { title: "Start dates", source: "form", chart: "bar", groupBy: "Start date", dateBucket: "month", hideEmpty: true },
        ]),
      ],
    },
  },
  {
    key: "quick-poll",
    name: "Quick poll",
    description: "One question, instant results. Share the link and watch the chart move.",
    icon: "lucide:vote",
    category: "Forms",
    root: {
      title: "Quick Poll",
      icon: "lucide:vote",
      children: [
        {
          title: "Poll",
          icon: "lucide:vote",
          key: "form",
          form: {
            settings: { mode: "focus", confirmation: "Vote counted. Thanks!" },
            questions: [{ type: "single_choice", title: "Where should we go for the team lunch?", required: true, options: ["Pizza", "Sushi", "Tacos", "Salads"], allowOther: true }],
          },
        },
        results("form", [total("form", "Votes"), { title: "Votes", source: "form", chart: "donut", groupBy: "Where should we go for the team lunch?", hideEmpty: true }]),
      ],
    },
  },
  {
    key: "knowledge-quiz",
    name: "Knowledge check quiz",
    description: "A self-grading quiz with answer keys, partial credit, explanations and a hand-graded question.",
    icon: "lucide:graduation-cap",
    category: "Forms",
    root: {
      title: "Knowledge Check",
      icon: "lucide:graduation-cap",
      markdown: "Objective questions score themselves on the server. Paragraph answers wait for a reviewer in Responses → Needs review. Results show right after submitting; change that in the quiz's Settings.",
      children: [
        {
          title: "Science quiz",
          icon: "lucide:clipboard-check",
          key: "form",
          form: {
            description: "Ten minutes, six questions. Good luck!",
            settings: { quiz: { enabled: true, passPercent: 60, release: "immediate", releaseAt: null, showScore: true, showCorrect: true, showExplanations: true, maxAttempts: null, scoreSelection: "best", shuffleQuestions: true } },
            questions: [
              { type: "single_choice", title: "Which planet is closest to the Sun?", required: true, options: ["Venus", "Mercury", "Mars", "Earth"], correct: ["Mercury"], points: 1, explanation: "Mercury orbits at about 58 million km from the Sun." },
              { type: "multiple_choice", title: "Which of these are noble gases?", options: ["Helium", "Nitrogen", "Neon", "Argon", "Oxygen"], correct: ["Helium", "Neon", "Argon"], partialCredit: true, points: 3, explanation: "Group 18: helium, neon, argon, krypton, xenon and radon." },
              { type: "true_false", title: "Sound travels faster in water than in air.", correct: ["True"], points: 1, explanation: "About 1,480 m/s in water versus 343 m/s in air." },
              { type: "short_text", title: "What process do plants use to turn light into energy?", accepted: ["photosynthesis"], points: 2 },
              { type: "number", title: "What is the boiling point of water at sea level, in °C?", value: 100, tolerance: 0, points: 1 },
              { type: "long_text", title: "In two or three sentences, explain why the sky is blue.", points: 4 },
            ],
          },
        },
        results("form", [
          total("form", "Attempts"),
          { title: "Average score", source: "form", chart: "number", aggregate: "average", valueProperty: "Score" },
          { title: "Pass vs. fail", source: "form", chart: "donut", groupBy: "Passed" },
          { title: "Grading status", source: "form", chart: "bar", groupBy: "Grade status", hideEmpty: true },
        ], "These charts read the score columns the quiz fills in. The official scores live with each response; open the quiz's Responses tab to review and release."),
      ],
    },
  },
  {
    key: "timed-exam",
    name: "Timed exam",
    description: "A 30-minute exam with approved participants, a random pick of questions per person, review before submit and a live monitor.",
    icon: "lucide:timer",
    category: "Forms",
    root: {
      title: "Timed Exam",
      icon: "lucide:timer",
      markdown: "Add your participants' emails in the exam's Settings, publish, and share the link. Watch progress live in the Attempts tab; give extra time or end an attempt there. Results stay hidden until you release them.",
      children: [
        {
          title: "Midterm exam",
          icon: "lucide:timer",
          key: "form",
          form: {
            description: "Answer every question you can. Your answers save as you go.",
            settings: {
              access: "signed_in",
              mode: "focus",
              quiz: { enabled: true, passPercent: 50, release: "manual", releaseAt: null, showScore: true, showCorrect: false, showExplanations: false, maxAttempts: 1, scoreSelection: "first", shuffleQuestions: true },
              exam: { enabled: true, durationMinutes: 30, minSubmitSeconds: 60, graceSeconds: 30, cooldownMinutes: null, participants: "approved", approved: ["student@example.com"], instructions: "Closed book. No notes, no other tabs. If something goes wrong, tell the organizer right away: they can give you extra time.", consent: "I'll complete this exam on my own, without help.", requestFullscreen: true },
            },
            questions: [
              { key: "core", type: "section", title: "Core questions" },
              { type: "single_choice", title: "2 + 2 × 3 = ?", required: true, options: ["12", "8", "10"], correct: ["8"], points: 2 },
              { type: "true_false", title: "Every square is a rectangle.", correct: ["True"], points: 1 },
              { type: "number", title: "What is 15% of 200?", value: 30, points: 2 },
              { key: "pool", type: "section", title: "Pick-two pool", description: "Each person gets two of these four.", pick: 2 },
              { type: "short_text", title: "Name the longest river in Africa.", accepted: ["Nile", "The Nile"], points: 2 },
              { type: "short_text", title: "What is the chemical symbol for gold?", accepted: ["Au"], points: 2 },
              { type: "single_choice", title: "Which ocean is the largest?", options: ["Atlantic", "Indian", "Pacific"], correct: ["Pacific"], points: 2 },
              { type: "number", title: "How many continents are there?", value: 7, points: 2 },
              { key: "essay", type: "section", title: "Written answer" },
              { type: "long_text", title: "Describe one way you'd check your answers in a timed exam.", points: 5 },
            ],
          },
        },
        results("form", [
          total("form", "Submitted"),
          { title: "Average score", source: "form", chart: "number", aggregate: "average", valueProperty: "Score" },
          { title: "Grading status", source: "form", chart: "donut", groupBy: "Grade status", hideEmpty: true },
          { title: "Pass vs. fail", source: "form", chart: "bar", groupBy: "Passed" },
        ], "For organizers only: keep this page private. Official scores live with each response; review hand-graded answers and release results from the exam's Responses tab."),
      ],
    },
  },
  {
    key: "sales-dashboard",
    name: "Sales pipeline dashboard",
    description: "A deals database with live charts: pipeline value by stage, wins per month and owners.",
    icon: "lucide:chart-no-axes-combined",
    category: "Analytics",
    root: {
      title: "Sales Dashboard",
      icon: "lucide:chart-no-axes-combined",
      markdown: "Charts read the Deals database below live. Add or edit deals and the dashboard follows.",
      charts: [
        { title: "Pipeline value", source: "deals", chart: "number", aggregate: "sum", valueProperty: "Value" },
        { title: "Deals", source: "deals", chart: "number" },
        { title: "Pipeline value by stage", source: "deals", chart: "bar", groupBy: "Stage", aggregate: "sum", valueProperty: "Value" },
        { title: "Deals by source", source: "deals", chart: "donut", groupBy: "Source", hideEmpty: true },
        { title: "Value closing per month", source: "deals", chart: "stacked_bar", groupBy: "Close date", dateBucket: "month", seriesBy: "Stage", aggregate: "sum", valueProperty: "Value", hideEmpty: true },
      ],
      children: [
        {
          title: "Deals",
          icon: "lucide:handshake",
          key: "deals",
          database: {
            properties: [
              { name: "Stage", type: "status", options: [{ name: "Lead", color: "gray" }, { name: "Qualified", color: "blue" }, { name: "Proposal", color: "yellow" }, { name: "Won", color: "green" }, { name: "Lost", color: "red" }] },
              { name: "Value", type: "number" },
              { name: "Source", type: "select", options: [{ name: "Inbound", color: "blue" }, { name: "Referral", color: "purple" }, { name: "Outbound", color: "orange" }, { name: "Event", color: "pink" }] },
              { name: "Close date", type: "date" },
              { name: "Company", type: "text" },
            ],
            views: [
              { name: "Pipeline", type: "board", groupBy: "Stage" },
              { name: "All deals", type: "table", sort: { property: "Close date", direction: "asc" } },
            ],
            rows: [
              { title: "Northwind renewal", values: { Stage: "Proposal", Value: 18000, Source: "Referral", "Close date": "2026-12-15", Company: "Northwind" } },
              { title: "Acme onboarding", values: { Stage: "Qualified", Value: 7500, Source: "Inbound", "Close date": "2027-01-10", Company: "Acme" } },
              { title: "Globex pilot", values: { Stage: "Won", Value: 12000, Source: "Event", "Close date": "2026-11-20", Company: "Globex" } },
              { title: "Initech upgrade", values: { Stage: "Lead", Value: 4000, Source: "Outbound", "Close date": "2027-02-01", Company: "Initech" } },
            ],
          },
        },
      ],
    },
  },
  {
    key: "project-dashboard",
    name: "Project dashboard",
    description: "Tasks with status, priority and effort, charted on one page.",
    icon: "lucide:chart-pie",
    category: "Analytics",
    root: {
      title: "Project Dashboard",
      icon: "lucide:chart-pie",
      markdown: "Every chart below reads the Tasks database. Use a chart's settings button to change what it shows, or add new ones with /chart.",
      charts: [
        { title: "Tasks", source: "tasks", chart: "number" },
        { title: "Effort remaining (points)", source: "tasks", chart: "number", aggregate: "sum", valueProperty: "Points" },
        { title: "By status", source: "tasks", chart: "donut", groupBy: "Status" },
        { title: "By priority", source: "tasks", chart: "bar", groupBy: "Priority", seriesBy: "Status" },
        { title: "Due per week", source: "tasks", chart: "line", groupBy: "Due", dateBucket: "week", hideEmpty: true },
      ],
      children: [
        {
          title: "Tasks",
          icon: "lucide:list-checks",
          key: "tasks",
          database: {
            properties: [
              { name: "Status", type: "status", options: [{ name: "To do", color: "gray" }, { name: "Doing", color: "blue" }, { name: "Done", color: "green" }] },
              { name: "Priority", type: "select", options: [{ name: "High", color: "red" }, { name: "Medium", color: "yellow" }, { name: "Low", color: "gray" }] },
              { name: "Points", type: "number" },
              { name: "Due", type: "date" },
            ],
            views: [
              { name: "Board", type: "board", groupBy: "Status" },
              { name: "All tasks", type: "table" },
            ],
            rows: [
              { title: "Write the brief", values: { Status: "Done", Priority: "High", Points: 2, Due: "2026-11-20" } },
              { title: "Interview five users", values: { Status: "Doing", Priority: "High", Points: 5, Due: "2026-12-04" } },
              { title: "Sketch the new flow", values: { Status: "To do", Priority: "Medium", Points: 3, Due: "2026-12-11" } },
              { title: "Plan the launch post", values: { Status: "To do", Priority: "Low", Points: 1, Due: "2026-12-18" } },
            ],
          },
        },
      ],
    },
  },
];
