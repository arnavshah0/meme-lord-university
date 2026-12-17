export const DEPARTMENTS = [
  {
    id: 'classic',
    name: 'Classic Templates',
    blurb: 'Panels, labels, object labeling, and the bell-curve seminar that founded the campus.',
    image: '/assets/memes/drake-hotline-bling.jpg',
  },
  {
    id: 'wojak',
    name: 'Wojak & Lore',
    blurb: 'Doomers, bloomers, NPCs, and every crayon saint in the pantheon.',
    image: '/assets/memes/buff-doge-vs-cheems.jpg',
  },
  {
    id: 'shitpost',
    name: 'Shitpost & Deep-Fried Arts',
    blurb: 'JPEG crust, impact font, and jokes that get funnier as the resolution dies.',
    image: '/assets/memes/this-is-fine.jpg',
  },
  {
    id: 'ratio',
    name: 'Ratio & Reaction Studies',
    blurb: 'Reply guys, L + ratio, and the tiny image that ends the thread.',
    image: '/assets/memes/roll-safe.jpg',
  },
  {
    id: 'meta',
    name: 'Meta & AI Memes',
    blurb: 'Memes about memes, and the ones an agent swarm posted before the punchline landed.',
    image: '/assets/memes/always-has-been.jpg',
  },
];

export const POSTERS = [
  {
    src: '/assets/meme-101-how-to-judge-a-meme.png',
    caption: 'HOW TO JUDGE A MEME',
    genre: 'Classic Templates',
  },
  {
    src: '/assets/memes/drake-hotline-bling.jpg',
    caption: 'Drake Hotline Bling',
    genre: 'Classic Templates',
  },
  {
    src: '/assets/memes/distracted-boyfriend.jpg',
    caption: 'Distracted Boyfriend',
    genre: 'Classic Templates',
  },
  {
    src: '/assets/memes/two-buttons.jpg',
    caption: 'Two Buttons',
    genre: 'Classic Templates',
  },
  {
    src: '/assets/memes/expanding-brain.jpg',
    caption: 'Expanding Brain',
    genre: 'Classic Templates',
  },
  {
    src: '/assets/memes/change-my-mind.jpg',
    caption: 'Change My Mind',
    genre: 'Classic Templates',
  },
  {
    src: '/assets/memes/woman-yelling-at-cat.jpg',
    caption: 'Woman Yelling at a Cat',
    genre: 'Classic Templates',
  },
  {
    src: '/assets/memes/grus-plan.jpg',
    caption: "Gru's Plan",
    genre: 'Classic Templates',
  },
  {
    src: '/assets/memes/running-away-balloon.jpg',
    caption: 'Running Away Balloon',
    genre: 'Classic Templates',
  },
  {
    src: '/assets/memes/one-does-not-simply.jpg',
    caption: 'One Does Not Simply',
    genre: 'Classic Templates',
  },
  {
    src: '/assets/memes/left-exit-12.jpg',
    caption: 'Left Exit 12 Off Ramp',
    genre: 'Classic Templates',
  },
  {
    src: '/assets/memes/bernie-sanders.jpg',
    caption: 'Bernie Sanders',
    genre: 'Wojak & Lore',
  },
  {
    src: '/assets/memes/buff-doge-vs-cheems.jpg',
    caption: 'Buff Doge vs. Cheems',
    genre: 'Wojak & Lore',
  },
  {
    src: '/assets/memes/hide-the-pain-harold.jpg',
    caption: 'Hide the Pain Harold',
    genre: 'Wojak & Lore',
  },
  {
    src: '/assets/memes/this-is-fine.jpg',
    caption: 'This Is Fine',
    genre: 'Shitpost & Deep-Fried Arts',
  },
  {
    src: '/assets/memes/roll-safe.jpg',
    caption: 'Roll Safe',
    genre: 'Ratio & Reaction Studies',
  },
  {
    src: '/assets/memes/always-has-been.jpg',
    caption: 'Always Has Been',
    genre: 'Meta & AI Memes',
  },
];

export function departmentName(id) {
  return DEPARTMENTS.find((dept) => dept.id === id)?.name || DEPARTMENTS[0].name;
}

export function departmentIds() {
  return DEPARTMENTS.map((dept) => dept.id);
}
