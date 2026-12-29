import { applyTheme, readTheme, saveTheme, scheme } from './theme-preference.mjs';
import './design.css';
import './public.css';

const theme = document.querySelector('.theme-control select');
theme.value = readTheme();
applyTheme(theme.value);
theme.addEventListener('change', () => saveTheme(theme.value));
scheme?.addEventListener('change', () => applyTheme(theme.value));

const menu = document.querySelector('.nav-toggle');
const navigation = document.getElementById('site-nav');
function setMenu(open) {
  menu.setAttribute('aria-expanded', String(open));
  menu.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
  navigation.classList.toggle('expanded', open);
}
menu.addEventListener('click', () => setMenu(menu.getAttribute('aria-expanded') !== 'true'));
navigation.addEventListener('click', event => {
  if (event.target.closest('a')) setMenu(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    setMenu(false);
    menu.focus();
  }
});

document.querySelectorAll('[data-switcher]').forEach(group => {
  group.addEventListener('click', event => {
    const target = event.target.closest('[data-switch]');
    if (!target) return;
    group.querySelectorAll('[data-switch]').forEach(button => button.setAttribute('aria-pressed', String(button === target)));
    group.querySelectorAll('[data-option]').forEach(panel => { panel.hidden = panel.dataset.option !== target.dataset.switch; });
    if (group.hasAttribute('data-mode')) group.dataset.mode = target.dataset.switch;
  });
});

document.querySelectorAll('[data-copy-code]').forEach(button => {
  let timer;
  button.addEventListener('click', async () => {
    const label = button.querySelector('[aria-live]');
    const code = button.closest('.code-panel').querySelector('code').textContent;
    try {
      await navigator.clipboard.writeText(code);
      label.textContent = 'Copied';
    } catch {
      label.textContent = 'Select the text to copy it';
    }
    clearTimeout(timer);
    timer = setTimeout(() => { label.textContent = 'Copy'; }, 2200);
  });
});

const trace = document.querySelector('[data-trace]');
const graph = trace.querySelector('.hero-graph');
const convergence = document.querySelector('[data-convergence]');
const toggle = trace.querySelector('[data-animation-toggle]');
const status = trace.querySelector('[data-trace-status]');
const inView = new Set();
let playing = true;
function updateAnimation() {
  graph.classList.toggle('playing', playing && inView.has(trace) && !document.hidden);
  convergence.classList.toggle('in-view', inView.has(convergence) && !document.hidden);
  toggle.setAttribute('aria-pressed', String(!playing));
  toggle.textContent = playing ? 'Pause animation' : 'Play animation';
  status.textContent = playing ? 'Execution trace' : 'Animation paused';
}
const observer = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (entry.isIntersecting) inView.add(entry.target);
    else inView.delete(entry.target);
  }
  updateAnimation();
});
observer.observe(trace);
observer.observe(convergence);
document.addEventListener('visibilitychange', updateAnimation);
toggle.addEventListener('click', () => { playing = !playing; updateAnimation(); });
trace.querySelector('[data-trace-replay]').addEventListener('click', () => {
  graph.classList.add('reset-animation');
  graph.getBoundingClientRect();
  graph.classList.remove('reset-animation');
  playing = true;
  updateAnimation();
});
