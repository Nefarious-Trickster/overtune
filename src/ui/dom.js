// Small DOM helpers shared by the menus and HUD.

export const $ = (id) => document.getElementById(id);

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null) node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return node;
}

export function toast(text, { error = false, ms = 3200 } = {}) {
  const t = el('div', { class: `toast${error ? ' err' : ''}`, role: error ? 'alert' : 'status' }, text);
  $('toasts').append(t);
  setTimeout(() => {
    t.classList.add('out');
    setTimeout(() => t.remove(), 450);
  }, ms);
}

/** A short line in the event feed at the side of the screen: at most four show, each fading on its own. */
export function feed(text, { bad = false, ms = 7000 } = {}) {
  const box = $('feed');
  if (!box) return;
  const p = el('p', { class: bad ? 'bad' : '' }, text);
  box.append(p);
  while (box.children.length > 4) box.firstElementChild.remove();
  setTimeout(() => {
    p.classList.add('out');
    setTimeout(() => p.remove(), 650);
  }, ms);
}

const openModals = [];

export function showModal(id) {
  const m = $(id);
  if (!m.hidden) return;
  m.hidden = false;
  openModals.push(id);
  const focus = m.querySelector('[autofocus], input:not([type=hidden]):not([type=file]):not([type=radio]), button.primary, button');
  focus?.focus();
}

export function hideModal(id) {
  const m = $(id);
  m.hidden = true;
  const i = openModals.lastIndexOf(id);
  if (i >= 0) openModals.splice(i, 1);
}

export function topModal() {
  return openModals[openModals.length - 1] ?? null;
}

/** Ask for a line of text. Resolves to the string, or null when cancelled. */
export function askText(title, text, value = '', okLabel = 'OK') {
  return new Promise((resolve) => {
    $('prompt-title').textContent = title;
    $('prompt-text').textContent = text;
    $('prompt-text').hidden = !text;
    $('prompt-ok').textContent = okLabel;
    const input = $('prompt-input');
    input.hidden = false;
    input.value = value;
    finishPrompt(resolve, () => input.value.trim() || null);
    showModal('prompt');
    input.select();
  });
}

/** Ask yes or no. Resolves to true or false. */
export function confirmBox(title, text, okLabel = 'OK') {
  return new Promise((resolve) => {
    $('prompt-title').textContent = title;
    $('prompt-text').textContent = text;
    $('prompt-text').hidden = false;
    $('prompt-ok').textContent = okLabel;
    $('prompt-input').hidden = true;
    finishPrompt(resolve, () => true, false);
    showModal('prompt');
    $('prompt-ok').focus();
  });
}

let promptCancel = null;

function finishPrompt(resolve, value, cancelValue = null) {
  const form = $('prompt-form');
  const cancelBtn = $('prompt-cancel');
  const done = (v) => {
    form.onsubmit = null;
    cancelBtn.onclick = null;
    promptCancel = null;
    hideModal('prompt');
    resolve(v);
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    done(value());
  };
  cancelBtn.onclick = () => done(cancelValue);
  promptCancel = () => done(cancelValue);
}

/** Close the top modal as if Cancel were pressed. Returns false if none was open. */
export function cancelTopModal() {
  const id = topModal();
  if (!id) return false;
  if (id === 'prompt' && promptCancel) promptCancel();
  else hideModal(id);
  return true;
}
