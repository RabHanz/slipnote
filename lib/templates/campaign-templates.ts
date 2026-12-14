/** A ready-made comment-to-DM campaign shown in the public template gallery. */
export interface CampaignTemplate {
  /** URL key: /templates/<slug> and /login?template=<slug>. Never rename one that is live. */
  slug: string;
  title: string;
  category: string;
  audience: string;
  summary: string;
  goal: string;
  /** Uppercase; the first one is the main keyword and appears in triggerExample. */
  keywords: string[];
  /** The DM the campaign sends: greets {username}, ends with the link. */
  dmMessage: string;
  /** A comment that would trigger the campaign, shown on the gallery card. */
  triggerExample: string;
  /** The DM as a follower would see it: a sample name, the link without https://. */
  privateReplyPreview: string;
  setupMinutes: number;
  outcome: string;
  bestFor: string[];
  playbook: string[];
  metrics: string[];
}

type TemplateDraft = Omit<CampaignTemplate, "privateReplyPreview"> & {
  /** Name the preview greets, in place of {username}. */
  previewName: string;
};

// The preview is built from the DM itself, so the card can never show a message the campaign doesn't send.
function withPreview({ previewName, ...template }: TemplateDraft): CampaignTemplate {
  return {
    ...template,
    privateReplyPreview: template.dmMessage
      .replace("{username}", previewName)
      .replace("https://", ""),
  };
}

export const CAMPAIGN_TEMPLATES: CampaignTemplate[] = [
  {
    slug: "dtc-product-link",
    title: "Shop link reply",
    category: "Online shops",
    audience: "Brands that sell online",
    summary:
      "Someone comments LINK on a product reel and gets the product page in a private message, plus the size guide or bundle if you add them.",
    goal: "Send a product link",
    keywords: ["LINK", "SHOP", "BUY"],
    dmMessage:
      "Hi {username}! Here's the product you asked about: https://yourstore.com/product",
    triggerExample: "LINK pls",
    previewName: "Maya",
    setupMinutes: 4,
    outcome: "People who ask for the link get it while they still want the product.",
    bestFor: ["Product launches", "Customer video reels", "Creator collaborations"],
    playbook: [
      "Pick a reel where the product is easy to see.",
      "Start with LINK, SHOP and BUY. Add the product's name if people type it.",
      "Send the product page and one line on why it's worth a look.",
      "Check which posts send the most replies, then make more like them.",
    ],
    metrics: ["Replies sent", "Link clicks", "Repeat comments skipped"],
  },
  {
    slug: "real-estate-lead-form",
    title: "Listing inquiry form",
    category: "Lead capture",
    audience: "Real estate agents and brokerages",
    summary:
      "When someone comments on a listing reel, send them your inquiry form, a link to book a viewing, or your guide to the area.",
    goal: "Collect buyer and seller leads",
    keywords: ["HOME", "LISTING", "VALUE"],
    dmMessage:
      "Hi {username}, thanks for asking about this one. Fill in this short form and I'll send the full details and the next viewing times: https://yourlink.com/home",
    triggerExample: "HOME info?",
    previewName: "Jordan",
    setupMinutes: 5,
    outcome: "Interest in the comments becomes named leads, with contact details and a moving date.",
    bestFor: ["Listing reels", "Area guides", "Home valuation posts"],
    playbook: [
      "Start with one listing, or one post about the local market.",
      "Choose words a buyer would type, like HOME or LISTING. Emojis make poor triggers.",
      "Link a form that asks for contact details and when they plan to move.",
      "Call the best leads yourself, the same day.",
    ],
    metrics: ["Form opens", "Replies sent", "Viewings booked"],
  },
  {
    slug: "fitness-plan",
    title: "Free training plan",
    category: "Coaching",
    audience: "Fitness coaches and creators",
    summary:
      "Anyone who comments PLAN, FIT or START gets your workout plan by DM. It works the same for a macro guide or a coaching application.",
    goal: "Deliver a free guide",
    keywords: ["PLAN", "FIT", "START"],
    dmMessage:
      "Hey {username}, here's the plan from the reel. Enjoy! https://yourlink.com/fitness-plan",
    triggerExample: "PLAN please",
    previewName: "Sam",
    setupMinutes: 3,
    outcome: "Followers who are ready to start get the plan, and you get a list of people to coach.",
    bestFor: ["Workout reels", "Before-and-after posts", "Challenge launches"],
    playbook: [
      "Show the result in the reel and ask viewers to comment one word.",
      "Keep the DM short and about the plan you promised.",
      "Once they have the free plan, offer the coaching application.",
      "After a busy reel, read the failed and skipped log to see who you missed.",
    ],
    metrics: ["Plans sent", "Challenge sign-ups", "Coaching applications"],
  },
  {
    slug: "course-webinar",
    title: "Free class sign-up",
    category: "Courses",
    audience: "Course creators and teachers",
    summary:
      "A comment of WEBINAR, CLASS or LEARN on a teaching post gets the sign-up page for your webinar or free lesson.",
    goal: "Fill a launch waitlist",
    keywords: ["WEBINAR", "CLASS", "LEARN"],
    dmMessage:
      "Hi {username}! Here's where to save your seat for the free class: https://yourlink.com/webinar",
    triggerExample: "WEBINAR!",
    previewName: "Alex",
    setupMinutes: 4,
    outcome: "Views on your teaching posts turn into names on your launch list.",
    bestFor: ["Course launches", "Short trainings", "Live workshops"],
    playbook: [
      "Use a teaching reel that shows real results.",
      "Put one keyword in the caption, and keep two more for people who type it differently.",
      "Send the sign-up link with the date and what they'll learn.",
      "Compare replies across your unpaid posts before you pay to boost one.",
    ],
    metrics: ["Sign-ups", "Replies sent", "Attendance"],
  },
  {
    slug: "beauty-price-list",
    title: "Salon prices and booking",
    category: "Beauty and wellness",
    audience: "Salons, spas and independent stylists",
    summary:
      "When people comment PRICE, MENU or BOOK, reply privately with your price list and booking page.",
    goal: "Answer price and availability questions",
    keywords: ["PRICE", "MENU", "BOOK"],
    dmMessage:
      "Hi {username}, here are our prices and the booking page: https://yourlink.com/booking",
    triggerExample: "PRICE?",
    previewName: "Riley",
    setupMinutes: 4,
    outcome: "You stop typing the same price answer under every post, and the people asking go straight to booking.",
    bestFor: ["Before-and-after reels", "Price list posts", "Open slots this week"],
    playbook: [
      "Pick a post where people already ask what it costs.",
      "Link a booking page with your services in clear groups.",
      "Stick to prices and services. Leave out medical or miracle claims.",
      "Change the link whenever your prices or opening hours change.",
    ],
    metrics: ["Booking page clicks", "Replies sent", "New bookings"],
  },
  {
    slug: "restaurant-menu",
    title: "Menu and table booking",
    category: "Food and drink",
    audience: "Restaurants, cafés and bars",
    summary:
      "Send your menu, table booking link or this week's specials to anyone who comments MENU, TABLE or RESERVE.",
    goal: "Share the menu and take bookings",
    keywords: ["MENU", "TABLE", "RESERVE"],
    dmMessage:
      "Hi {username}! Here's our menu, and you can book a table here: https://yourlink.com/menu",
    triggerExample: "MENU pls",
    previewName: "Taylor",
    setupMinutes: 3,
    outcome: "Food reels fill tables, and you can see which post brought people in.",
    bestFor: ["Specials", "New menu launches", "Weekend bookings"],
    playbook: [
      "Pick your most appetizing reel and ask for a comment in the caption.",
      "Send a menu or booking page that works well on a phone.",
      "Only say tables are limited when they are.",
      "Reuse the campaign for each season's specials.",
    ],
    metrics: ["Menu views", "Tables booked", "Replies per post"],
  },
  {
    slug: "event-rsvp",
    title: "Event RSVP",
    category: "Events",
    audience: "Venues, communities and launch teams",
    summary:
      "People who comment RSVP get the form and the event details by DM. TICKET and JOIN work too, and can point to a ticket page instead.",
    goal: "Collect RSVPs",
    keywords: ["RSVP", "TICKET", "JOIN"],
    dmMessage:
      "Hi {username}, here are the event details and your RSVP link: https://yourlink.com/rsvp",
    triggerExample: "RSVP me",
    previewName: "Morgan",
    setupMinutes: 4,
    outcome: "You end up with a guest list you can count, built from the comments.",
    bestFor: ["Pop-ups", "Workshops", "Community meetups"],
    playbook: [
      "Attach it to the announcement, or to a recap of the last event.",
      "Lead with RSVP, and add TICKET and JOIN for people who think in tickets.",
      "Send one link with the date, the place and a confirmation.",
      "Pause the campaign once the event is over.",
    ],
    metrics: ["RSVPs", "Ticket page clicks", "Replies per post"],
  },
  {
    slug: "creator-media-kit",
    title: "Media kit for brands",
    category: "Brand deals",
    audience: "Creators and talent agencies",
    summary:
      "Send your media kit, rates or partnership form to brands that comment COLLAB, KIT or RATES.",
    goal: "Handle brand partnership requests",
    keywords: ["COLLAB", "KIT", "RATES"],
    dmMessage:
      "Hi {username}, thanks for reaching out! Here's my media kit and the partnership form: https://yourlink.com/media-kit",
    triggerExample: "COLLAB?",
    previewName: "Casey",
    setupMinutes: 4,
    outcome: "Brands get your kit the moment they ask, without digging through your bio.",
    bestFor: ["Pinned portfolio reels", "Case studies", "Brand outreach posts"],
    playbook: [
      "Pin a portfolio reel or a post about working with you.",
      "Use the words brands already comment, like COLLAB and RATES.",
      "Send the media kit and ask one question to qualify them.",
      "Go through the replies each week and flag the deals worth chasing.",
    ],
    metrics: ["Brand inquiries", "Media kit clicks", "Qualified deals"],
  },
].map(withPreview);

export function getCampaignTemplate(slug: string | null | undefined): CampaignTemplate | null {
  return CAMPAIGN_TEMPLATES.find((template) => template.slug === slug) ?? null;
}

export function getCampaignTemplateSlugs(): string[] {
  return CAMPAIGN_TEMPLATES.map((template) => template.slug);
}
