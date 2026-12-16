import {onLocaleChange, t} from './i18n.js';

const FEATURES = ['replay', 'analyze', 'share'];
const GUTTER = 12;
const GAP = 10;
const MAX_WIDTH = 420;

export function initFeatureDrawer() {
  const drawer = document.getElementById('feature-drawer');
  if (!drawer) return;
  const title = document.getElementById('drawer-title');
  const body = document.getElementById('drawer-body');
  const points = document.getElementById('drawer-points');
  const closeButton = drawer.querySelector('.card-drawer-close');
  const triggers = [...document.querySelectorAll('[data-feature-drawer]')];
  let activeTrigger = null;
  let activeFeature = null;
  let animation = null;
  let action = 0;
  let frame = 0;
  let closing = false;

  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

  function updateTriggers() {
    triggers.forEach(button => {
      const open = button === activeTrigger && !drawer.hidden;
      button.setAttribute('aria-expanded', String(open));
      const label = button.querySelector('[data-i18n]');
      if (label) label.textContent = t(open ? 'features.hideDetails' : 'features.details');
      const icon = button.lastElementChild;
      if (icon?.getAttribute('aria-hidden') === 'true') icon.textContent = open ? '−' : '＋';
    });
  }

  function renderContent(feature) {
    title.textContent = t('features.' + feature + '.title');
    body.textContent = t('features.' + feature + '.body');
    points.replaceChildren(...[1, 2, 3].map(number => {
      const item = document.createElement('li');
      item.textContent = t('drawer.' + feature + '.point' + number);
      return item;
    }));
  }

  function layout(trigger) {
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = window.innerHeight;
    const width = Math.min(MAX_WIDTH, viewportWidth - GUTTER * 2);
    const rect = trigger.getBoundingClientRect();
    drawer.style.width = width + 'px';
    drawer.style.maxHeight = Math.max(180, viewportHeight - GUTTER * 2) + 'px';
    const height = drawer.getBoundingClientRect().height;
    const below = viewportHeight - rect.bottom - GAP - GUTTER;
    const above = rect.top - GAP - GUTTER;
    const right = viewportWidth - rect.right - GAP - GUTTER;
    const left = rect.left - GAP - GUTTER;
    const fits = space => space >= height;
    const sideWidth = Math.min(width, 340);
    let placement;
    if (fits(below)) placement = 'below';
    else if (fits(above)) placement = 'above';
    else if (right >= sideWidth && (!fits(left) || right >= left)) placement = 'right';
    else if (left >= sideWidth) placement = 'left';
    else placement = [['above', above], ['below', below], ['right', right], ['left', left]]
      .sort((a, b) => b[1] - a[1])[0][0];

    const triggerCenterX = rect.left + rect.width / 2;
    const triggerCenterY = rect.top + rect.height / 2;
    let x = 0;
    let y = 0;
    if (placement === 'below') {
      x = clamp(triggerCenterX - width / 2, GUTTER, viewportWidth - width - GUTTER);
      y = rect.bottom + GAP;
    } else if (placement === 'above') {
      x = clamp(triggerCenterX - width / 2, GUTTER, viewportWidth - width - GUTTER);
      y = rect.top - GAP - height;
    } else if (placement === 'right') {
      x = rect.right + GAP;
      y = clamp(triggerCenterY - height / 2, GUTTER, viewportHeight - height - GUTTER);
    } else {
      x = rect.left - GAP - width;
      y = clamp(triggerCenterY - height / 2, GUTTER, viewportHeight - height - GUTTER);
    }

    const originX = clamp(triggerCenterX - x, 0, width);
    const originY = clamp(triggerCenterY - y, 0, height);
    drawer.dataset.placement = placement;
    drawer.style.left = x + 'px';
    drawer.style.top = y + 'px';
    drawer.style.setProperty('--drawer-origin', originX + 'px ' + originY + 'px');
    return {left: x, top: y, width, height, placement};
  }

  function clipFor(placement) {
    if (placement === 'below') return 'inset(0 0 100% 0 round 14px)';
    if (placement === 'above') return 'inset(100% 0 0 0 round 14px)';
    if (placement === 'right') return 'inset(0 100% 0 0 round 14px)';
    return 'inset(0 0 0 100% round 14px)';
  }

  function travelFor(placement) {
    if (placement === 'below') return {x: 0, y: -14};
    if (placement === 'above') return {x: 0, y: 14};
    if (placement === 'right') return {x: -14, y: 0};
    return {x: 14, y: 0};
  }

  function stopAnimation() {
    animation?.cancel();
    animation = null;
  }

  function animateOpen(target) {
    stopAnimation();
    if (reducedMotion()) return;
    const travel = travelFor(target.placement);
    animation = drawer.animate([
      {
        opacity: 0,
        transform: 'translate(' + travel.x + 'px,' + travel.y + 'px) scale(.96)',
        clipPath: clipFor(target.placement)
      },
      {opacity: 1, transform: 'translate(0,0) scale(1)', clipPath: 'inset(0 round 14px)'}
    ], {duration: 320, easing: 'cubic-bezier(.22,1,.36,1)'});
  }

  function animateLayout(previous, next) {
    stopAnimation();
    if (reducedMotion() || !previous) return;
    const unchanged = ['left', 'top', 'width', 'height']
      .every(key => Math.abs(previous[key] - next[key]) < .5);
    if (unchanged) return;
    animation = drawer.animate([
      {
        left: previous.left + 'px',
        top: previous.top + 'px',
        width: previous.width + 'px',
        height: previous.height + 'px',
        opacity: .72
      },
      {
        left: next.left + 'px',
        top: next.top + 'px',
        width: next.width + 'px',
        height: next.height + 'px',
        opacity: 1
      }
    ], {duration: 300, easing: 'cubic-bezier(.22,1,.36,1)'});
  }

  function open(trigger) {
    const feature = trigger.dataset.featureDrawer;
    if (!FEATURES.includes(feature)) return;
    if (!drawer.hidden && activeTrigger === trigger) {
      close({restoreFocus: true});
      return;
    }
    const wasOpen = !drawer.hidden;
    const previous = wasOpen ? drawer.getBoundingClientRect() : null;
    stopAnimation();
    closing = false;
    activeTrigger?.setAttribute('aria-expanded', 'false');
    activeTrigger = trigger;
    activeFeature = feature;
    renderContent(feature);
    drawer.hidden = false;
    drawer.style.visibility = 'hidden';
    const target = layout(trigger);
    drawer.style.visibility = '';
    updateTriggers();
    if (wasOpen) animateLayout(previous, target);
    else animateOpen(target);
    const current = ++action;
    closeButton.focus({preventScroll: true});
    if (animation && current === action) {
      const finished = animation;
      finished.finished.then(() => {
        if (current === action && animation === finished) animation = null;
      }).catch(() => {});
    }
  }

  function finishClose() {
    stopAnimation();
    drawer.hidden = true;
    drawer.style.transform = '';
    drawer.style.opacity = '';
    drawer.style.clipPath = '';
    drawer.style.visibility = '';
    activeTrigger = null;
    activeFeature = null;
    closing = false;
    updateTriggers();
  }

  function close({restoreFocus = false, animate = true} = {}) {
    if (drawer.hidden || closing) return;
    const trigger = activeTrigger;
    const placement = drawer.dataset.placement ?? 'below';
    const current = ++action;
    stopAnimation();
    activeTrigger?.setAttribute('aria-expanded', 'false');
    activeTrigger = null;
    activeFeature = null;
    closing = true;
    updateTriggers();
    if (restoreFocus) trigger?.focus({preventScroll: true});
    if (!animate || reducedMotion()) {
      finishClose();
      return;
    }
    const travel = travelFor(placement);
    animation = drawer.animate([
      {opacity: 1, transform: 'translate(0,0) scale(1)', clipPath: 'inset(0 round 14px)'},
      {
        opacity: 0,
        transform: 'translate(' + travel.x + 'px,' + travel.y + 'px) scale(.96)',
        clipPath: clipFor(placement)
      }
    ], {duration: 220, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards'});
    animation.finished.then(() => {
      if (current === action && drawer.hidden === false) finishClose();
    }).catch(() => {});
  }

  triggers.forEach(trigger => trigger.addEventListener('click', () => open(trigger)));
  closeButton.addEventListener('click', () => close({restoreFocus: true}));
  document.addEventListener('pointerdown', event => {
    if (drawer.hidden || drawer.contains(event.target) || event.target.closest('[data-feature-drawer]')) return;
    close({restoreFocus: false});
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !drawer.hidden) {
      event.preventDefault();
      close({restoreFocus: true});
    }
  });

  function keepAnchored() {
    frame = 0;
    if (drawer.hidden || !activeTrigger) return;
    const rect = activeTrigger.getBoundingClientRect();
    if (rect.bottom < -32 || rect.top > window.innerHeight + 32) {
      close({restoreFocus: false, animate: false});
      return;
    }
    const previous = drawer.getBoundingClientRect();
    stopAnimation();
    const next = layout(activeTrigger);
    if (Math.abs(previous.top - next.top) < .5 && Math.abs(previous.left - next.left) < .5) return;
  }

  function onViewportChange() {
    if (frame) return;
    frame = requestAnimationFrame(keepAnchored);
  }
  window.addEventListener('resize', onViewportChange);
  window.addEventListener('scroll', onViewportChange, {passive: true, capture: true});

  onLocaleChange(() => {
    if (!activeFeature || drawer.hidden) {
      updateTriggers();
      return;
    }
    const previous = drawer.getBoundingClientRect();
    stopAnimation();
    renderContent(activeFeature);
    drawer.style.visibility = 'hidden';
    const next = layout(activeTrigger);
    drawer.style.visibility = '';
    updateTriggers();
    animateLayout(previous, next);
  });
  updateTriggers();
}
