import type { OptionColor, PropertyType, ViewType } from "./types";
import type { FormSettings, QuestionType } from "./forms";
import type { Aggregate, ChartType } from "./ops/analytics";
import { DEVELOPMENT_TEMPLATES } from "./developmentTemplates";
import { FORM_TEMPLATES } from "./formTemplates";

/** Built-in templates people can add in one click. Everything they create is ordinary, editable data. */
export interface GalleryProperty {
  name: string;
  type: PropertyType;
  options?: { name: string; color: OptionColor }[];
  formula?: string;
}
export interface GalleryView {
  name: string;
  type: ViewType;
  groupBy?: string;
  date?: string;
  sort?: { property: string; direction: "asc" | "desc" };
  hidden?: string[];
  /** Equality filters on named select/status options, resolved to the installed option IDs. */
  choices?: { property: string; option: string }[];
}
/** A question in a form template; `key` names it for branching (options' goTo, sections' next). */
export interface GalleryQuestion {
  key?: string;
  type: QuestionType;
  title: string;
  description?: string;
  required?: boolean;
  /** Option labels, or { label, goTo } where goTo is a section key or "submit". */
  options?: (string | { label: string; goTo: string })[];
  allowOther?: boolean;
  scale?: { min: number; max: number; minLabel?: string; maxLabel?: string };
  rows?: string[];
  columns?: string[];
  /** Sections: the key of the section that follows, or "submit". */
  next?: string;
  validation?: { min?: number; max?: number; integer?: boolean; maxLength?: number; minSelected?: number; maxSelected?: number };
  /* Quizzes: the key names options by label ("True"/"False" for true/false). */
  points?: number;
  correct?: string[];
  accepted?: string[];
  value?: number;
  tolerance?: number;
  partialCredit?: boolean;
  explanation?: string;
  /** Sections in exams: ask this many of the section's questions per attempt. */
  pick?: number;
}
export interface GalleryForm {
  description?: string;
  settings?: Partial<FormSettings>;
  questions: GalleryQuestion[];
}
/**
 * A chart block on a template page. `source` is the key of a database or form installed earlier
 * in the same template; `groupBy`, `seriesBy` and `valueProperty` name its properties (for a form,
 * its question titles), resolved to the installed ids.
 */
export interface GalleryChart {
  title: string;
  source: string;
  chart: ChartType;
  groupBy?: string;
  seriesBy?: string;
  aggregate?: Aggregate;
  valueProperty?: string;
  dateBucket?: "day" | "week" | "month" | "year";
  hideEmpty?: boolean;
}
export interface GalleryNode {
  title: string;
  icon?: string;
  markdown?: string;
  children?: GalleryNode[];
  /** Names this node for charts elsewhere in the template. */
  key?: string;
  /** Installs as a form page (with its response database) instead of a document. */
  form?: GalleryForm;
  /** Chart blocks added after the markdown, in pairs side by side. */
  charts?: GalleryChart[];
  database?: {
    properties: GalleryProperty[];
    views: GalleryView[];
    rows?: { title: string; values?: Record<string, unknown>; markdown?: string }[];
    templates?: { title: string; values?: Record<string, unknown>; markdown?: string; children?: GalleryNode[] }[];
  };
}
export interface GalleryTemplate {
  key: string;
  name: string;
  description: string;
  icon: string;
  category: "Projects" | "Personal" | "Work" | "Content" | "Forms" | "Analytics";
  root: GalleryNode;
}

const STATUS = (names: [string, OptionColor][]) => names.map(([name, color]) => ({ name, color }));

export const GALLERY: GalleryTemplate[] = [
  ...FORM_TEMPLATES,
  ...DEVELOPMENT_TEMPLATES,
  {
    key: "video-projects",
    name: "Video projects",
    description: "Plan, script, film and publish videos. Every video has its own shot list and film schedule.",
    icon: "🎬",
    category: "Content",
    root: {
      title: "Video Projects",
      icon: "🎬",
      database: {
        properties: [
          { name: "Stage", type: "status", options: STATUS([["Idea", "gray"], ["Research/Planning", "blue"], ["Scripting", "yellow"], ["Filming", "orange"], ["Editing", "purple"], ["Published", "green"]]) },
          { name: "Video No.", type: "text" },
          { name: "Niche", type: "select", options: [] },
          { name: "Sponsor", type: "multi_select", options: [] },
          { name: "Platform", type: "multi_select", options: STATUS([["YouTube", "red"], ["TikTok", "pink"], ["Instagram", "purple"], ["Shorts", "orange"]]) },
          { name: "Publish date", type: "date" },
          { name: "Length (min)", type: "number" },
          { name: "Views", type: "number" },
          { name: "Link", type: "url" },
          { name: "Days to publish", type: "formula", formula: 'if(empty(prop("Publish date")), "", dateBetween(prop("Publish date"), today(), "days"))' },
        ],
        views: [
          { name: "Pipeline", type: "board", groupBy: "Stage" },
          { name: "Calendar", type: "calendar", date: "Publish date" },
          { name: "All videos", type: "table", sort: { property: "Publish date", direction: "desc" } },
          { name: "Gallery", type: "gallery" },
        ],
        templates: [
          {
            title: "New video",
            values: { Stage: "Idea" },
            markdown: "## Title Ideas\n\n## Thumbnail Ideas\n\n## Planning\n\n## Script\n\n## Sponsor Information\n\n## Shot List\n\n## Film Schedule\n\n## Editing\n\n## Publishing",
            children: [
              {
                title: "Shot List",
                icon: "lucide:list-checks",
                database: {
                  properties: [
                    { name: "Chapter", type: "select", options: [] },
                    { name: "Comments", type: "text" },
                    { name: "FPS", type: "select", options: STATUS([["24", "gray"], ["25", "blue"], ["30", "green"], ["50", "orange"], ["60", "purple"], ["120", "pink"]]) },
                    { name: "Gathered", type: "checkbox" },
                    { name: "Location", type: "select", options: [] },
                    { name: "Shot", type: "multi_select", options: STATUS([["Wide", "gray"], ["Medium", "blue"], ["Close-up", "green"], ["Insert", "orange"], ["Screen recording", "purple"]]) },
                    { name: "Tags", type: "select", options: STATUS([["A-roll", "blue"], ["B-roll", "green"], ["Audio", "orange"]]) },
                  ],
                  views: [{ name: "Shots", type: "table" }],
                },
              },
              {
                title: "Film Schedule",
                icon: "lucide:calendar",
                database: {
                  properties: [
                    { name: "Date", type: "date" },
                    { name: "Time", type: "date" },
                    { name: "Location", type: "select", options: [] },
                    { name: "People", type: "text" },
                  ],
                  views: [{ name: "Schedule", type: "table" }, { name: "Calendar", type: "calendar", date: "Date" }],
                },
              },
            ],
          },
        ],
      },
    },
  },
  {
    key: "projects-tasks",
    name: "Projects & tasks",
    description: "Track tasks by status and priority with due dates, a board and a 'days left' formula.",
    icon: "✅",
    category: "Projects",
    root: {
      title: "Tasks",
      icon: "✅",
      database: {
        properties: [
          { name: "Status", type: "status", options: STATUS([["Not started", "gray"], ["In progress", "blue"], ["Done", "green"]]) },
          { name: "Priority", type: "select", options: STATUS([["High", "red"], ["Medium", "yellow"], ["Low", "gray"]]) },
          { name: "Due", type: "date" },
          { name: "Project", type: "select", options: [] },
          { name: "Days left", type: "formula", formula: 'if(empty(prop("Due")), "", dateBetween(prop("Due"), today(), "days"))' },
        ],
        views: [
          { name: "Board", type: "board", groupBy: "Status" },
          { name: "All tasks", type: "table", sort: { property: "Due", direction: "asc" } },
          { name: "Calendar", type: "calendar", date: "Due" },
        ],
        rows: [{ title: "Try Max's slash menu", values: { Status: "Not started", Priority: "Medium" } }],
        templates: [{ title: "Task", values: { Status: "Not started" }, markdown: "## Goal\n\n\n## Notes\n\n\n## Checklist\n\n- [ ] " }],
      },
    },
  },
  {
    key: "meeting-notes",
    name: "Meeting notes",
    description: "A meetings database with a ready agenda, notes and action items template.",
    icon: "🗓️",
    category: "Work",
    root: {
      title: "Meetings",
      icon: "🗓️",
      database: {
        properties: [
          { name: "Date", type: "date" },
          { name: "Type", type: "select", options: STATUS([["1:1", "blue"], ["Team", "green"], ["Planning", "purple"], ["Review", "orange"]]) },
          { name: "Created", type: "created_time" },
        ],
        views: [{ name: "Recent", type: "table", sort: { property: "Date", direction: "desc" } }, { name: "Calendar", type: "calendar", date: "Date" }],
        templates: [{ title: "Meeting {{today}}", values: { Date: "{{today}}" }, markdown: "## Agenda\n\n- \n\n## Notes\n\n\n## Decisions\n\n- \n\n## Action items\n\n- [ ] " }],
      },
    },
  },
  {
    key: "reading-list",
    name: "Reading list",
    description: "Books, articles and courses with ratings, shown as a gallery.",
    icon: "📚",
    category: "Personal",
    root: {
      title: "Reading List",
      icon: "📚",
      database: {
        properties: [
          { name: "Type", type: "select", options: STATUS([["Book", "brown"], ["Article", "blue"], ["Course", "purple"], ["Podcast", "orange"]]) },
          { name: "Status", type: "status", options: STATUS([["Want to read", "gray"], ["Reading", "blue"], ["Finished", "green"]]) },
          { name: "Author", type: "text" },
          { name: "Rating", type: "select", options: STATUS([["★★★★★", "yellow"], ["★★★★", "yellow"], ["★★★", "yellow"], ["★★", "gray"], ["★", "gray"]]) },
          { name: "Link", type: "url" },
        ],
        views: [{ name: "Gallery", type: "gallery" }, { name: "By status", type: "board", groupBy: "Status" }, { name: "Table", type: "table" }],
        templates: [{ title: "New book", values: { Type: "Book", Status: "Want to read" }, markdown: "## Why I'm reading this\n\n\n## Key ideas\n\n- \n\n## Quotes\n\n> " }],
      },
    },
  },
  {
    key: "content-calendar",
    name: "Content calendar",
    description: "Posts across channels on a calendar, with drafts and a publishing board.",
    icon: "📅",
    category: "Content",
    root: {
      title: "Content Calendar",
      icon: "📅",
      database: {
        properties: [
          { name: "Status", type: "status", options: STATUS([["Draft", "gray"], ["Ready", "yellow"], ["Scheduled", "blue"], ["Posted", "green"]]) },
          { name: "Channel", type: "multi_select", options: STATUS([["Blog", "brown"], ["Newsletter", "blue"], ["LinkedIn", "blue"], ["X", "gray"], ["Instagram", "purple"]]) },
          { name: "Publish on", type: "date" },
        ],
        views: [{ name: "Calendar", type: "calendar", date: "Publish on" }, { name: "Board", type: "board", groupBy: "Status" }, { name: "Table", type: "table" }],
        templates: [{ title: "New post", values: { Status: "Draft" }, markdown: "## Angle\n\n\n## Draft\n\n" }],
      },
    },
  },
  {
    key: "journal",
    name: "Journal",
    description: "A private daily journal. Each new entry is dated and starts with gentle prompts.",
    icon: "📓",
    category: "Personal",
    root: {
      title: "Journal",
      icon: "📓",
      database: {
        properties: [
          { name: "Date", type: "date" },
          { name: "Mood", type: "select", options: STATUS([["Great", "green"], ["Good", "blue"], ["Okay", "yellow"], ["Low", "gray"]]) },
        ],
        views: [{ name: "Entries", type: "list", sort: { property: "Date", direction: "desc" } }, { name: "Calendar", type: "calendar", date: "Date" }],
        templates: [{ title: "{{today}}", values: { Date: "{{today}}" }, markdown: "## Grateful for\n\n- \n\n## Today\n\n\n## Tomorrow I want to\n\n- [ ] " }],
      },
    },
  },
  {
    key: "weekly-planner",
    name: "Weekly planner",
    description: "One page for the week: priorities, a to-do list per day and a short review.",
    icon: "🗒️",
    category: "Personal",
    root: {
      title: "Weekly Planner",
      icon: "🗒️",
      markdown:
        "> [!TIP]\n> Duplicate this page every Monday.\n\n## Top 3 priorities\n\n1. \n2. \n3. \n\n## Monday\n\n- [ ] \n\n## Tuesday\n\n- [ ] \n\n## Wednesday\n\n- [ ] \n\n## Thursday\n\n- [ ] \n\n## Friday\n\n- [ ] \n\n## Weekend\n\n- [ ] \n\n---\n\n## Review\n\nWhat went well? What will I change next week?",
    },
  },
  {
    key: "wiki",
    name: "Personal wiki",
    description: "A home for how-tos and references, with nested pages ready to fill.",
    icon: "📖",
    category: "Work",
    root: {
      title: "Wiki",
      icon: "📖",
      markdown: "Everything I want to remember, in one place.\n\n> [!INFO]\n> Add a subpage for each topic. Use / to insert blocks and @ to link pages.",
      children: [
        { title: "Getting started", icon: "🚀", markdown: "## Setup\n\n\n## Accounts\n\n" },
        { title: "How-tos", icon: "🛠️", markdown: "- " },
        { title: "References", icon: "🔖", markdown: "| Name | Link | Notes |\n| --- | --- | --- |\n|  |  |  |" },
      ],
    },
  },
];

/** Empty, reusable starter for a product company. No company-specific records or policies. */
const tracker = (title: string, extra: GalleryProperty[] = []): GalleryNode => ({
  title, database: {
    properties: [
      { name: "Status", type: "select", options: STATUS([["Planned", "gray"], ["In progress", "blue"], ["Done", "green"]]) },
      { name: "Owner", type: "person" },
      { name: "Due", type: "date" },
      ...extra,
    ],
    views: [{ name: "All", type: "table" }, { name: "Board", type: "board", groupBy: "Status" }],
  },
});
const notes = (title: string): GalleryNode => ({ title });
export const PRODUCT_COMPANY_SECTIONS: GalleryNode[] = [
  { title: "Products", icon: "📦", children: [{ title: "Product template", children: [tracker("Roadmap"), notes("Product decisions")] }] },
  { title: "Engineering", icon: "⚙️", children: [tracker("Engineering work"), tracker("Incidents"), notes("Engineering standards")] },
  { title: "Design", icon: "🎨", children: [tracker("Experience reviews"), notes("Design principles")] },
  { title: "Studio", icon: "🎬", children: [GALLERY.find(t => t.key === "video-projects")!.root, notes("Brand and voice")] },
  { title: "Customers", icon: "👥", children: [tracker("Customer feedback"), tracker("Customer research")] },
  { title: "Business", icon: "💼", children: [tracker("Financial records"), tracker("Legal and launch requirements"), notes("Business metrics")] },
  { title: "Operations", icon: "🧭", children: [tracker("Decision log"), notes("Procedures"), notes("Operating model")] },
];
