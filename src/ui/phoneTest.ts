/** "Test with your phone": a modal dialog with a still picture of the model from straight above. */
import { $ } from './dom';

let opener: HTMLElement | undefined;

export const isPhoneTestOpen = () => !$('phone-test').hidden;

/**
 * Open the dialog once `draw` has drawn the picture into the dialog's canvas (it returns false
 * if it could not). Focus returns to `from` on close.
 */
export function openPhoneTest(from: HTMLElement, draw: (canvas: HTMLCanvasElement) => boolean) {
  if (!draw($<HTMLCanvasElement>('phone-canvas'))) return;
  opener = from;
  $('phone-test').hidden = false;
  setBehindDialogInert(true);
  $('phone-test-close').focus();
}

export function closePhoneTest() {
  if (!isPhoneTestOpen()) return;
  $('phone-test').hidden = true;
  setBehindDialogInert(false);
  if (opener?.isConnected) opener.focus();
  opener = undefined;
}

/** The dialog is modal: everything behind it is taken out of focus and the a11y tree. */
function setBehindDialogInert(on: boolean) {
  for (const el of document.querySelectorAll<HTMLElement>('.panel, #result, .stage > :not(#phone-test)')) el.inert = on;
}

/** Keep Tab / Shift+Tab inside the open dialog. */
function trapFocus(e: KeyboardEvent) {
  if (e.key !== 'Tab' || !isPhoneTestOpen()) return;
  const dialog = $('phone-test');
  const items = [...dialog.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')];
  if (!items.length) return;
  const i = items.indexOf(document.activeElement as HTMLElement);
  const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : i === items.length - 1 ? 0 : i + 1;
  e.preventDefault();
  items[next].focus();
}

export function initPhoneTest() {
  document.addEventListener('keydown', trapFocus);
  $('phone-test-close').addEventListener('click', closePhoneTest);
}
