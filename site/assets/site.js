'use strict';
const one = (selector) => document.querySelector(selector);
const menu = one('.menu');
const nav = one('#links');
function navigation(open) {
  menu.setAttribute('aria-expanded', String(open));
  nav.classList.toggle('open', open);
}
menu.addEventListener('click', () => navigation(!nav.classList.contains('open')));
nav.addEventListener('click', () => navigation(false));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && nav.classList.contains('open')) {
    navigation(false);
    menu.focus();
  }
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('nav')) navigation(false);
});
const quote = one('.voice blockquote');
const lines = [
  quote.textContent,
  '“And before you say seven, look up.”',
  '“I was beginning to think I’d lost you both.”',
  '“Constantly. It’s how I know which bits of the map to fix.”',
];
let line = 0;
const turn = one('.voice button');
turn.hidden = false;
turn.addEventListener('click', () => {
  line = (line + 1) % lines.length;
  quote.textContent = lines[line];
});
const screenImage = one('#screen');
const enlarge = one('[data-expand]');
const views = {
  editor: [screenImage.alt, one('#description').textContent],
  guide: [
    'The guided first-card workspace with a structured character draft',
    'Answer short prompts about a character, a setting and a reason to start talking.',
  ],
  preview: [
    'Quill chat preview with the example character’s greeting',
    'Read the opening in context. Switch greetings to see how a different first line changes the scene.',
  ],
};
const advice = one('.picker article');
const formats = {
  png: [...advice.querySelectorAll('h3,p')].map((el) => el.textContent),
  json: [
    'Text for another tool',
    'Export readable card fields for editing, version control or automation. Choose the schema your destination accepts.',
    'Keep the portrait separately. A JSON export does not bundle image files.',
  ],
  charx: [
    'A character with assets',
    'Pack the V3 card and its embedded assets into one archive. Use Quill CHARX to keep supported Backyard data for later edits.',
    'Check that the receiving editor supports CHARX and any custom extensions.',
  ],
  byaf: [
    'More than one opening scene',
    'Take a Backyard character, scenes and images together. Check the conversation setting before sharing. Keep an editable archive as your master copy.',
    'For SillyTavern, use its BYAF option and import as a new character. Replacing a card can skip scenario chats and backgrounds.',
  ],
  qst: [
    'A private profile backup',
    'Use the downloaded editor to make an encrypted recovery copy. Close SillyTavern before backing up the full profile. Verify the backup and keep the passphrase separately.',
    'Includes sensitive data such as chats and credentials. Never share a profile backup as a character card.',
  ],
};
document.querySelectorAll('[data-selector]').forEach((group) => {
  const buttons = [...group.querySelectorAll('button')];
  for (const button of buttons)
    button.addEventListener('click', () => {
      buttons.forEach((el) => el.setAttribute('aria-pressed', String(el === button)));
      const key = button.dataset.pick;
      if (group.dataset.selector === 'screen') {
        screenImage.src = enlarge.href = 'media/' + key + '.webp';
        [screenImage.alt, one('#description').textContent] = views[key];
        enlarge.setAttribute('aria-label', 'Enlarge ' + button.textContent + ' view');
      } else {
        one('.file').textContent = '.' + key;
        advice.querySelectorAll('h3,p').forEach((el, i) => (el.textContent = formats[key][i]));
      }
    });
  group.addEventListener('keydown', (e) => {
    if (!buttons.includes(e.target) || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    const next =
      buttons[
        (buttons.indexOf(e.target) + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length
      ];
    next.focus();
    next.click();
  });
});
const dialog = one('dialog');
const video = one('video');
const photo = one('dialog img');
let opener;
function show(event) {
  if (!dialog.showModal || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  opener = event.currentTarget;
  const image = opener === enlarge;
  photo.hidden = !image;
  video.hidden = image;
  one('#viewer-title').textContent = image ? screenImage.alt : 'Quill in 30 seconds';
  if (image) {
    photo.src = screenImage.src;
    photo.alt = screenImage.alt;
  }
  dialog.showModal();
  if (!image)
    video.play().catch(() => {
      /* Native controls remain available. */
    });
}
document.querySelectorAll('[data-tour],[data-expand]').forEach((el) => el.addEventListener('click', show));
one('dialog button').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', (e) => {
  if (e.target === dialog && !dialog.matches(':hover')) dialog.close();
});
dialog.addEventListener('close', () => {
  video.pause();
  opener?.focus({ preventScroll: true });
});

// Paint the sky once per layout. The points remain still while reading.
const sky = one('#stars');
function draw() {
  const w = sky.clientWidth,
    h = sky.clientHeight,
    scale = Math.min(2, devicePixelRatio);
  sky.width = w * scale;
  sky.height = h * scale;
  const c = sky.getContext('2d');
  if (!c) return;
  c.scale(scale, scale);
  let seed = 29;
  function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  for (let i = 0; i < (w * h) / 2500; i++) {
    const x = random() * w,
      y = random() * h;
    if ((w > 700 && x > w * 0.59 && x < w * 0.89) || (w <= 700 && x > w * 0.23 && x < w * 0.76)) continue;
    const r = random() ** 3 * 1 + 0.32;
    c.fillStyle = 'rgba(255,214,158,' + (0.12 + random() * 0.53) + ')';
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  }
  for (const [x, y, k] of [
    [0.04, 0.29, 4],
    [0.33, 0.12, 4],
    [0.46, 0.74, 6],
    [0.12, 0.9, 3],
    [0.946, 0.25, 4],
    [0.52, 0.59, 3],
  ]) {
    const a = x * w,
      b = y * h;
    if (w < 700 && x > 0.2 && x < 0.8) continue;
    c.fillStyle = '#ffda9c';
    c.shadowBlur = 10;
    c.shadowColor = '#ff9b47';
    c.beginPath();
    c.moveTo(a, b - k * 1.6);
    c.lineTo(a + k * 0.25, b - k * 0.3);
    c.lineTo(a + k, b);
    c.lineTo(a + k * 0.25, b + k * 0.3);
    c.lineTo(a, b + k * 1.6);
    c.lineTo(a - k * 0.25, b + k * 0.3);
    c.lineTo(a - k, b);
    c.lineTo(a - k * 0.25, b - k * 0.3);
    c.fill();
  }
}
new ResizeObserver(draw).observe(sky);
