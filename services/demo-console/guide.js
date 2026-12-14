import { $, el, money } from './ui.js';
import { cases, explain, sampleFor } from './lessons.mjs';

export function setupGuide(state, orders) {
  let key = 'ok';
  const buttons = new Map();
  for (const [id, info] of Object.entries(cases)) {
    const button = el('button');
    button.append(el('span', String(buttons.size + 1).padStart(2, '0')), el('strong', info.title), el('small', info.topic));
    button.onclick = () => { key = id; render(); };
    buttons.set(id, button);
    $('cases').append(button);
  }

  function render() {
    const item = cases[key];
    for (const [id, button] of buttons) button.setAttribute('aria-pressed', String(id === key));
    $('lesson-tag').textContent = item.topic;
    $('question').textContent = item.question;
    $('context').textContent = item.context;
    $('expect').replaceChildren(...item.expect.map(text => el('li', text)));
    const sample = sampleFor(state, key);
    $('prepare').disabled = !sample;
    $('review-last').hidden = !orders.findDemo(key);
    if (sample) {
      $('sample').replaceChildren(el('strong', sample.productId + ' · ' + sample.name),
        el('span', sample.quantity + ' × ' + money(sample.unitPrice, sample.currency)),
        el('strong', money(sample.unitPrice * sample.quantity, sample.currency)));
    } else {
      $('sample').textContent = 'Chưa có sản phẩm phù hợp. Kiểm tra bảng giá và tồn kho rồi bấm Cập nhật.';
    }
    const replicas = state.registry?.['payment-service']?.length ?? 0;
    $('conditions').textContent = [sample && 'Kho hiện có ' + sample.available + ' sản phẩm khả dụng.',
      key === 'lost_response' && 'Registry ghi nhận ' + replicas +
      ' bản sao Payment. Để thấy Gateway đổi bản sao, cần ít nhất hai bản sao hoạt động và bật ENABLE_FAULTS=1.']
      .filter(Boolean).join(' ');
  }

  $('prepare').onclick = () => {
    const sample = sampleFor(state, key);
    if (sample) orders.prepare(key, sample);
  };
  $('review-last').onclick = () => orders.review(key);
  return render;
}

export function setupExplanation() {
  let selected;
  let index;
  let lesson;
  let manual = false;

  function showStep(n, clicked = true) {
    if (clicked) manual = true;
    index = n;
    const step = lesson.steps[n];
    for (const [i, button] of [...$('stages').children].entries()) {
      button.setAttribute('aria-pressed', String(n === i));
    }
    $('stage-title').textContent = 'Bước ' + (n + 1) + ' · ' + step.name;
    $('explain-step').textContent = step.text;
    $('observations').replaceChildren(...step.observations.map(text => el('code', text)));
    $('prev').disabled = n === 0;
    $('next').textContent = n === lesson.steps.length - 1 ? 'Xem lại từ đầu' : 'Tiếp →';
  }

  $('prev').onclick = () => showStep(index - 1);
  $('next').onclick = () => showStep((index + 1) % lesson.steps.length);

  return (entry, rows) => {
    $('explanation').hidden = !entry;
    if (!entry) return;
    lesson = explain(entry, rows, money);
    const key = [entry.key || entry.order?.orderId, entry.order?.state, entry.calls.length, entry.sending].join('/');
    if (key !== selected) {
      selected = key;
      manual = false;
    }
    $('case-title').textContent = cases[entry.demo || entry.scenario]?.title ?? 'Giải thích đơn hàng';
    $('finding').textContent = lesson.headline;
    $('proof').textContent = lesson.proof;
    $('walk').hidden = $('stages').hidden = !entry.order || entry.sending;
    if ($('walk').hidden) return;
    if ($('stages').childElementCount !== lesson.steps.length) {
      $('stages').replaceChildren(...lesson.steps.map((step, n) => {
        const button = el('button');
        button.append(el('strong', (n + 1) + '. ' + step.name), el('small'));
        button.onclick = () => showStep(n);
        return button;
      }));
    }
    lesson.steps.forEach((step, i) => { $('stages').children[i].lastElementChild.textContent = step.state; });
    showStep(manual ? index : lesson.focus, false);
  };
}
