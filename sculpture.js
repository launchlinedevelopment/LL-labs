const canvas = document.querySelector('#light');
const ctx = canvas.getContext('2d');
const forms = ['Helix', 'Orbit', 'Pulse'];
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const play = document.querySelector('#motion');
let current = 0;

function renderSize() {
  return Math.min(1800, Math.round(canvas.clientWidth * Math.max(1.5, devicePixelRatio)));
}

function draw() {
  const size = renderSize();
  canvas.width = canvas.height = size;
  ctx.scale(size / 1000, size / 1000);
  ctx.translate(500, 500);
  ctx.rotate(-0.68);
  ctx.scale(.94, .94);
  ctx.globalCompositeOperation = 'lighter';

  // Keep the same individual fibers and sparks when the display changes size.
  let seed = 123;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const tau = 2 * Math.PI;
  const {sin, cos} = Math;
  for (let n = 0; n < 1250; n++) {
    const stray = n > 960;
    const u = (random() - .5) * (stray ? 1.65 : 1);
    const offset = (random() - .5) * (stray ? 65 : 7);
    const phase = random() * tau;
    const bright = random() < .07;
    const light = stray ? .045 : bright ? .46 : .114;
    ctx.lineWidth = bright ? .85 : .57;
    ctx.strokeStyle = 'rgba(255,74,13,' + light + ')';
    ctx.beginPath();
    for (let i = 0; i <= 340; i++) {
      const t = i * tau / 340;
      const wobble = offset + 2 * sin(phase + t * 4);
      let x, y;
      if (current === 0) {
        const twist = t * 3 + u * 1.9;
        const r = 290 + 65 * cos(3*t + .8) + 155 * u * cos(twist) + wobble;
        x = (r + 45) * cos(t) + 62 * sin(2*t + u);
        y = r * sin(t) * .79 + 120 * sin(2*t - .2) + 195 * u * sin(twist);
      } else if (current === 1) {
        const angle = u * 3.5;
        const a = (391 + wobble) * cos(t);
        const b = (134 + 60 * cos(angle * 3) + wobble) * sin(t);
        x = a * cos(angle) - b * sin(angle);
        y = b * cos(angle) + a * sin(angle);
      } else {
        const r = 286 + 75 * sin(t * 6 + u * 4) + wobble;
        x = (r + u * 155) * cos(t);
        y = (r + u * 155) * sin(t);
      }
      ctx.lineTo(x,y);
      if (random() < .022) {
        const spread = stray ? 190 : 10;
        const dot = random() ** 5 * 2.6 + .34;
        ctx.fillStyle = 'rgba(255,118,43,' + random() * .83 + ')';
        ctx.fillRect(x + spread*(random()-.5), y + spread*(random()-.5), dot, dot);
      }
    }
    ctx.stroke();
  }
}

function setPaused(paused) {
  canvas.style.animationPlayState = paused ? 'paused' : 'running';
  play.setAttribute('aria-label', paused ? 'Play animation' : 'Pause animation');
  play.classList.toggle('paused', paused);
}
play.onclick = () => setPaused(!play.classList.contains('paused'));
setPaused(motion.matches);
motion.onchange = () => setPaused(motion.matches);
for (const button of document.querySelectorAll('[data-step]')) {
  button.onclick = () => {
    current = (current + Number(button.dataset.step) + forms.length) % forms.length;
    document.querySelector('#form').textContent = forms[current];
    document.querySelector('#number').textContent = '0' + (current + 1);
    draw();
  };
}
draw();
let resizeTimer;
const observer = new ResizeObserver(() => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (canvas.width !== renderSize()) draw();
  }, 180);
});
observer.observe(canvas);
