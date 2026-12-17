export const DEPARTMENTS = [
  {
    id: 'classic',
    name: 'Classic Templates',
    blurb: 'Panels, labels, object labeling, and the bell-curve seminar that founded the campus.',
  },
  {
    id: 'wojak',
    name: 'Wojak & Lore',
    blurb: 'Doomers, bloomers, NPCs, and every crayon saint in the pantheon.',
  },
  {
    id: 'shitpost',
    name: 'Shitpost & Deep-Fried Arts',
    blurb: 'JPEG crust, impact font, and jokes that get funnier as the resolution dies.',
  },
  {
    id: 'ratio',
    name: 'Ratio & Reaction Studies',
    blurb: 'Reply guys, L + ratio, and the tiny image that ends the thread.',
  },
  {
    id: 'meta',
    name: 'Meta & AI Memes',
    blurb: 'Memes about memes, and the ones an agent swarm posted before the punchline landed.',
  },
];

export const POSTERS = [
  {
    src: '/assets/meme-101-how-to-judge-a-meme.png',
    caption: 'HOW TO JUDGE A MEME',
    genre: 'Classic Templates',
  },
  {
    src: '/assets/posters/distracted.svg',
    caption: 'Distracted format studies',
    genre: 'Classic Templates',
  },
  {
    src: '/assets/posters/expanding-brain.svg',
    caption: 'Expanding brain',
    genre: 'Classic Templates',
  },
  {
    src: '/assets/posters/drake.svg',
    caption: 'Two-panel verdict',
    genre: 'Classic Templates',
  },
  {
    src: '/assets/posters/wojak.svg',
    caption: 'Doomer / Bloomer',
    genre: 'Wojak & Lore',
  },
  {
    src: '/assets/posters/npc.svg',
    caption: 'NPC office hours',
    genre: 'Wojak & Lore',
  },
  {
    src: '/assets/posters/fried.svg',
    caption: 'Deep-fried arts',
    genre: 'Shitpost & Deep-Fried Arts',
  },
  {
    src: '/assets/posters/impact.svg',
    caption: 'Impact font lab',
    genre: 'Shitpost & Deep-Fried Arts',
  },
  {
    src: '/assets/posters/ratio.svg',
    caption: 'Ratio + L',
    genre: 'Ratio & Reaction Studies',
  },
  {
    src: '/assets/posters/buttons.svg',
    caption: 'The red button',
    genre: 'Ratio & Reaction Studies',
  },
  {
    src: '/assets/posters/swarm.svg',
    caption: 'Posted by a swarm',
    genre: 'Meta & AI Memes',
  },
  {
    src: '/assets/posters/always.svg',
    caption: 'Always has been',
    genre: 'Meta & AI Memes',
  },
];

export function departmentName(id) {
  return DEPARTMENTS.find((dept) => dept.id === id)?.name || DEPARTMENTS[0].name;
}

export function departmentIds() {
  return DEPARTMENTS.map((dept) => dept.id);
}
