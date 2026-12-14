// Expected behavior belongs to the scenario picker. Derive observations from the
// selected order, its ledger and correlated events, even if the demo went off script.
export const cases = {
  ok: {
    title: 'Đặt hàng bình thường', topic: 'Điều phối dịch vụ',
    question: 'Ai quyết định đơn đã hoàn tất?',
    context: 'Bạn gửi một yêu cầu. Gateway chọn bản sao Order. Order lần lượt hỏi giá, giữ hàng, yêu cầu thanh toán và xác nhận bán.',
    expect: ['So sánh giá tạm tính với giá Order đã chốt.', 'Phân biệt giữ hàng tạm thời với trừ kho khi bán.', 'Kiểm tra lúc nào Order ghi nhận hoàn tất.'],
  },
  shortage: {
    title: 'Không đủ hàng', topic: 'Thứ tự xử lý',
    question: 'Thẻ hợp lệ nhưng thiếu hàng thì có bị thu tiền?',
    context: 'Đơn mẫu đặt vượt số lượng có thể bán đúng một món. Tồn kho có thể thay đổi trước khi yêu cầu đến Inventory.',
    expect: ['Xem Inventory có từ chối giữ hàng không.', 'Kiểm tra đơn dừng ở bước nào và sổ cái có dòng thu tiền nào không.'],
  },
  declined: {
    title: 'Thẻ bị từ chối', topic: 'Giải phóng hàng',
    question: 'Hàng đã giữ sẽ đi đâu nếu thanh toán thất bại?',
    context: 'Nếu giữ hàng thành công, Payment sẽ mô phỏng từ chối thẻ. Order phải xử lý cả phần hàng đang giữ.',
    expect: ['Tìm bước giữ hàng trước khi gọi Payment.', 'Kiểm tra phản hồi từ chối và yêu cầu nhả hàng.', 'Đối chiếu số lần thu với sổ cái.'],
  },
  lost_client: {
    title: 'Client mất phản hồi', topic: 'Gửi lại yêu cầu tạo đơn',
    question: 'Bấm gửi lần nữa có tạo thêm đơn không?',
    context: 'Console bỏ phản hồi thành công đầu tiên từ Order. Trình duyệt nhận lỗi 502 và chưa biết kết quả đơn.',
    expect: ['Bấm “Gửi lại cùng khóa” khi thấy “Chưa rõ kết quả”.', 'Kiểm tra Order có trả lại đơn cũ không.', 'So sánh số lần bấm gửi và số lần thu tiền.'],
  },
  lost_response: {
    title: 'Payment mất phản hồi', topic: 'Chống thu tiền trùng',
    question: 'Nếu đã thu tiền mà mất phản hồi, thử lại có thu lần hai?',
    context: 'Khi bật mô phỏng lỗi, Payment ghi giao dịch rồi ngắt kết nối. Gateway có thể thử lại qua một bản sao khác. Order gửi cùng khóa thanh toán cho cùng một đơn.',
    expect: ['Tìm lượt gọi Payment bị mất kết nối.', 'Xem bản sao nào trả lại kết quả đã lưu.', 'So sánh số lượt gọi Payment với số dòng thu trong sổ cái.'],
  },
};

export function sampleFor(state, key) {
  const list = (state.prices || []).map(p => ({
    ...p, available: state.stock?.find(s => s.productId === p.productId)?.available,
  })).filter(p => Number.isSafeInteger(p.available) && p.available >= 0);
  const p = key === 'shortage' ? list.find(p => p.productId === 'P_LAST') ?? list[0] :
    list.find(p => p.available >= 2) ?? list.find(p => p.available > 0);
  if (!p) return null;
  const quantity = key === 'shortage' ? p.available + 1 : Math.min(p.available, 2);
  if (!Number.isSafeInteger(quantity * p.unitPrice)) return null;
  return { ...p, quantity };
}

export function explain(entry, rows, format) {
  const { order, ledger, calls, scenario, sending, stale } = entry;
  const steps = [];
  const step = (name, state, text, observations = []) => {
    steps.push({ name, state, text, observations: observations.filter(Boolean) });
  };
  const result = (headline, proof, focus = 0) => ({ headline, proof, steps, focus });
  const replay = calls.some(c => c.replay);
  const dropped = calls.some(c => c.error === 'Mất phản hồi (mô phỏng)');
  step('Gửi đơn', order ? 'Đã tiếp nhận' : sending ? 'Đang gửi' : entry.rejected ? 'Bị từ chối' : 'Chưa rõ',
    replay ? 'Order nhận ra khóa tạo đơn đã dùng và trả về đơn cũ. Khóa này khác với khóa mà Order dùng để gọi Payment.' :
    dropped ? 'Console đã bỏ phản hồi của Order. Gửi lại cùng khóa để hỏi kết quả của đúng yêu cầu cũ.' :
    'Gateway chuyển yêu cầu tạo đơn đến một bản sao Order. Order chịu trách nhiệm gọi các dịch vụ tiếp theo.',
    calls.map((c, i) => ['Lần ' + (i + 1), c.status && 'HTTP ' + c.status, c.via, c.replay ? 'Trả đơn cũ' : c.error].filter(Boolean).join(' · ')));
  if (sending) return result('Đang gửi yêu cầu qua Gateway', 'Chờ kết quả từ Order và sổ cái Payment.');
  if (!order) return entry.rejected ? result('Yêu cầu bị từ chối', 'Kiểm tra lỗi trong bảng các lần gửi.') :
    result('Client chưa biết kết quả', 'Mất phản hồi không cho biết tiền đã được thu hay chưa. Hãy bấm “Gửi lại cùng khóa”.');

  const seen = state => order.state === state || order.history.some(s => s.state === state);
  const data = rows.filter(r => r.orderId === order.orderId);
  const attempts = data.filter(r => r.operation === 'charge' && r.attempt > 0);
  const changed = attempts.some(a => a.attempt > 1 && attempts.some(b =>
    b.callId === a.callId && b.attempt < a.attempt && b.instanceId !== a.instanceId && b.error));
  const returned = attempts.some(a => a.replayed);
  const noStock = order.failureReason === 'out_of_stock';
  const declined = order.failureReason === 'payment_declined';
  const finished = ['FAILED', 'REFUNDED', 'COMPLETED'].includes(order.state);
  const skipped = finished ? 'Chưa ghi nhận' : 'Đang chờ';
  const total = format(order.totalAmount, order.currency);
  const confirmed = order.state === 'COMPLETED';
  const released = data.some(r => r.type === 'inventory.released' || (r.operation === 'release' && r.status === 200));
  const recorded = ledger ? 'Sổ cái ghi nhận ' + ledger.charges + ' lần thu và ' + ledger.refunds + ' lần hoàn.' :
    'Chưa đọc được sổ cái. Bấm Cập nhật để kiểm tra lại.';
  const count = attempts.length ? 'Quan sát được ' + attempts.length + ' lượt gọi thu tiền.' : 'Chưa có dữ liệu lượt gọi thu tiền.';
  step('Lấy giá', seen('PRICED') ? 'Đã chốt' : skipped,
    seen('PRICED') ? 'Order lấy đơn giá từ Pricing và chốt tổng tiền ' + total + '. Giá khi soạn đơn chỉ là tạm tính.' :
      'Chưa có bước chốt giá trong lịch sử Order.',
    order.items.map(i => i.sku + ' × ' + i.quantity + (i.unitPrice != null ? ' · Đơn giá ' + format(i.unitPrice, order.currency) : '')));
  step('Giữ hàng', noStock ? 'Thiếu hàng' : seen('RESERVED') ? 'Đã giữ' : skipped,
    noStock ? 'Inventory không thể giữ đủ hàng. Order dừng trước bước thanh toán.' :
      seen('RESERVED') ? 'Inventory tạm dành hàng cho đơn này. Khách khác không thể mua phần đang giữ. Tồn thực tế chỉ giảm khi xác nhận bán.' :
      'Order chưa ghi nhận giữ hàng thành công.', [order.reservation?.reservationId]);
  step('Thanh toán', declined ? 'Bị từ chối' : seen('PAID') ? 'Đã thu' : noStock ? 'Bỏ qua' : skipped,
    [noStock ? 'Đơn dừng ở Inventory.' : declined ? 'Payment từ chối giao dịch.' : count,
      changed && 'Sau lỗi kết nối, Gateway đã chuyển cùng yêu cầu sang bản sao khác.',
      returned && 'Các bản sao Payment dùng chung dữ liệu giao dịch. Khi nhận lại cùng khóa thanh toán, Payment tìm thấy kết quả đã lưu và trả lại.',
      recorded].filter(Boolean).join(' '),
    [...attempts.map(a => [a.instanceId, a.error === 'ECONNRESET' ? 'Mất kết nối' :
      a.error || (a.status ? 'HTTP ' + a.status : 'Chưa có phản hồi'),
      a.replayed && 'Trả kết quả cũ'].filter(Boolean).join(' · ')),
      ...(ledger?.entries || []).map(l => (l.kind === 'charge' ? 'Thu ' : 'Hoàn ') + format(l.amount, order.currency) + ' · ' + l.paymentId)]);
  step('Kết thúc', confirmed ? 'Hoàn tất' : order.state === 'REFUNDED' ? 'Đã hoàn' : finished ? 'Thất bại' : 'Đang xử lý',
    confirmed ? 'Order chỉ hoàn tất sau khi Inventory xác nhận bán. Các số dưới đây là tồn kho chung tại hai thời điểm, có thể chịu ảnh hưởng của đơn khác.' :
    released ? 'Inventory đã xác nhận nhả hàng. Số hàng đó có thể được đặt lại.' :
    noStock ? 'Không giữ đủ hàng nên đơn kết thúc thất bại.' :
    seen('REFUND_PENDING') ? 'Order không xác nhận bán được sau khi đã thu tiền và chuyển sang xử lý hoàn tiền.' :
    finished ? 'Đơn thất bại. Chưa có bằng chứng xác nhận nhả hàng trong các sự kiện gần đây.' :
    'Đơn vẫn đang xử lý. Order có thể tiếp tục đối soát sau khi một dịch vụ phục hồi.',
    order.items.map((i, n) => entry.before?.[n] != null && entry.after?.[n] != null &&
      i.sku + ' · Tồn kho ' + entry.before[n] + ' → ' + entry.after[n]));

  if (stale) return result('Đang xem kết quả đã lưu', 'Chưa đọc lại được Order. Dữ liệu có thể đã cũ.');
  if (!finished) return result('Order chưa có kết quả cuối cùng', recorded, 4);
  if (!ledger) return result('Chưa xác minh được số lần thu', recorded, 3);
  if (ledger.charges > 1) return result('Cần kiểm tra nhiều dòng thu trên cùng đơn', recorded, 3);
  if (order.state === 'REFUNDED') return result('Order đã ghi nhận hoàn tiền', recorded, 4);
  if (noStock) return result('Đơn dừng ở bước giữ hàng', recorded, 2);
  if (declined) return result('Thẻ bị từ chối' + (released ? ', kho đã nhả hàng' : ''), recorded, 3);
  if (!confirmed) return result('Order báo đơn thất bại', recorded, 4);
  if (ledger.charges !== 1 || ledger.refunds !== 0) return result('Kết quả Order và sổ cái cần đối chiếu', recorded, 3);
  if (replay) return result(calls.length + ' lần gửi, Order trả lại đơn cũ', recorded, 0);
  if (returned && attempts.length > 1) return result(attempts.length + ' lượt gọi Payment, một lần thu tiền',
    (changed ? 'Gateway đổi bản sao. ' : '') + 'Payment trả kết quả cũ. Sổ cái chỉ có một dòng thu.', 3);
  if (scenario === 'lost_response') return result('Đơn hoàn tất, chưa xác minh được lần thử lại',
    count + ' ' + recorded + ' Kiểm tra ENABLE_FAULTS và các sự kiện còn lưu.', 3);
  return result('Đơn hoàn tất, đã ghi nhận một lần thu', recorded, 4);
}
