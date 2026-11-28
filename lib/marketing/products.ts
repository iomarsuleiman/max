/**
 * The public product pages. Every claim here describes something Max does today; keep it that way
 * when features change (see docs/FORMS_RELEASE_EVIDENCE.md for what has been measured).
 */

export interface ProductPage {
  slug: "forms" | "quizzes" | "exams" | "analytics";
  name: string;
  /** Headline in the landing serif. */
  title: string;
  description: string;
  sections: { title: string; body: string }[];
  steps: string[];
  /** A guide or template a visitor can go to next. */
  related: ProductPage["slug"][];
}

export const PRODUCTS: ProductPage[] = [
  {
    slug: "forms",
    name: "Forms",
    title: "Ask anything. Keep every answer.",
    description: "Build a form in a page, share one link, and watch each response arrive as a row in a database you can sort, filter and chart.",
    sections: [
      { title: "Sixteen kinds of question", body: "Short and long answers, choices, dropdowns, scales, ratings, dates, times, email, phone, links, grids and file uploads, split into sections when a form gets long." },
      { title: "Classic or Focus", body: "Show every question on one page, or one at a time with a progress bar and a list to jump between questions. Respondents' drafts survive a reload." },
      { title: "Answers become a database", body: "Every response is a row in a normal Max database, with a column per question. Filter it, add views, link it to other pages." },
      { title: "Start from a page or a table", body: "Turn an existing database into a form, or start from a template: feedback surveys, bug reports, sign-ups, applications and more." },
      { title: "Who can answer", body: "Anyone with the link, or only people signed in to Max. Limit to one response each, set open and close times, and stop spam with a per-form rate limit." },
      { title: "Notices stay in Max", body: "Answers waiting for review, released quiz results and exam reminders arrive in the Max inbox. Nothing about a form is emailed to you or your respondents." },
    ],
    steps: ["Add a form from the templates gallery, or from any database.", "Write your questions and publish.", "Share the link and read responses as they arrive."],
    related: ["quizzes", "analytics"],
  },
  {
    slug: "quizzes",
    name: "Quizzes",
    title: "Grade it once. Fairly.",
    description: "Turn any form into a quiz with answer keys, points and feedback. Max scores each response on the server, so the answers never reach the respondent's browser.",
    sections: [
      { title: "Answer keys that stay hidden", body: "Correct answers and explanations are kept on the server. Respondents only see them when you release results." },
      { title: "Automatic and manual grading", body: "Choice, true/false, number and short answers are scored instantly. Long answers wait in a review queue for a person to grade." },
      { title: "Release when you're ready", body: "Show scores right away, on a date you choose, or when you release them by hand. Decide whether people see correct answers and explanations." },
      { title: "Attempts and pass marks", body: "Allow one attempt or several, keep the first, latest, best or average score, and set a pass mark. Shuffle question order per person." },
      { title: "Regrade without starting over", body: "Fix a key after the fact and regrade every response, with a history of each change." },
      { title: "See what was hard", body: "Per-question results show which questions most people missed, alongside the average score." },
    ],
    steps: ["Open a form's settings and turn it into a quiz.", "Add answer keys and points to each question.", "Publish, then release results when you choose."],
    related: ["exams", "forms"],
  },
  {
    slug: "exams",
    name: "Exams",
    title: "On time, every time.",
    description: "Timed exams with a server clock, autosave and attempt controls. When time is up, Max submits what was saved, even if the browser closed.",
    sections: [
      { title: "A clock people can't change", body: "The deadline lives on the server. Changing the device clock or reloading the page doesn't add time." },
      { title: "Autosave and reconnect", body: "Answers save as people type and are kept on the device while offline, then sent when the connection returns." },
      { title: "Scheduled windows", body: "Set when an exam opens and closes, how long each attempt lasts, a grace period and a cooldown between attempts." },
      { title: "Choose who sits it", body: "Anyone signed in, members of your organization, or an approved list. Question pools give each person a different draw, such as two questions out of four." },
      { title: "Watch it live", body: "See who has started, who has finished and how long each person has left. Give someone extra time or end an attempt." },
      { title: "Signals, not surveillance", body: "Max can note when a tab was hidden or full screen was left, for you to review. It never records the screen, camera or microphone." },
    ],
    steps: ["Turn on exam settings for a quiz.", "Set the window, duration and who can take it.", "Open the monitor while people take it."],
    related: ["quizzes", "analytics"],
  },
  {
    slug: "analytics",
    name: "Analytics",
    title: "See it at a glance.",
    description: "Chart blocks for any database: counts, sums and averages as bars, lines, donuts or a single number, right inside your pages.",
    sections: [
      { title: "Charts in your pages", body: "Add a chart block next to your notes. It reads a database live, so it is always up to date." },
      { title: "Group, count, average", body: "Group by any property, bucket dates by day, week, month or year, and count rows or take a sum, average, minimum or maximum." },
      { title: "Only what you can see", body: "Charts respect sharing. Someone viewing a shared page only counts the rows they are allowed to open." },
      { title: "Ready-made dashboards", body: "Form templates come with a results page already built, and Sales and Project dashboard templates are one click away." },
    ],
    steps: ["Type /chart in any page.", "Pick a database and what to group by.", "Choose bars, a line, a donut or a number."],
    related: ["forms", "quizzes"],
  },
];

export const productBySlug = (slug: string) => PRODUCTS.find((p) => p.slug === slug) ?? null;
