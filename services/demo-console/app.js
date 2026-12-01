"use strict";

// Static design data. JavaScript only fills the sample notifications and draws connections.
const services = {
  gateway: {
    running: true,
    registered: false,
    activity: "Sẵn sàng",
    events: [
      { time: "10:24:05", message: "Đơn #123: chuyển yêu cầu đến Order-1" },
      { time: "10:24:04", message: "Chọn bản sao theo round-robin" },
    ],
  },
  registry: {
    running: true,
    registered: false,
    activity: "8 bản sao đăng ký",
    events: [
      { time: "10:24:05", message: "Order-1: heartbeat được tiếp nhận" },
      { time: "10:24:03", message: "8 bản sao nghiệp vụ đã đăng ký" },
    ],
  },
  order: {
    running: true,
    registered: true,
    activity: "2/2 bản sao sẵn sàng",
    events: [
      { time: "10:24:05", message: "Đơn #123: hoàn tất điều phối" },
      { time: "10:24:04", message: "Đơn #123: đã xác nhận hàng" },
    ],
  },
  pricing: {
    running: true,
    registered: true,
    activity: "2/2 bản sao sẵn sàng",
    events: [
      { time: "10:24:02", message: "Đơn #123: đã lấy giá sản phẩm P1" },
      { time: "10:23:48", message: "Đơn #122: đã trả kết quả chốt giá" },
    ],
  },
  inventory: {
    running: true,
    registered: true,
    activity: "2/2 bản sao sẵn sàng",
    events: [
      { time: "10:24:04", message: "Đơn #123: đã xác nhận hàng" },
      { time: "10:24:02", message: "Đơn #123: giữ chỗ 2 sản phẩm P1" },
    ],
  },
  payment: {
    running: true,
    registered: true,
    activity: "2/2 bản sao sẵn sàng",
    events: [
      { time: "10:24:03", message: "Đơn #123: thanh toán thành công" },
      { time: "10:23:49", message: "Đơn #122: gửi lại cùng khóa, không tính tiền thêm" },
    ],
  },
};

const topology = document.getElementById("topology");
const businessPaths = document.getElementById("business-paths");
const registrationPaths = document.getElementById("registration-paths");

function createEventRow(event, latest) {
  const row = document.createElement("div");
  row.className = "event";
  if (latest) {
    row.classList.add("is-latest");
  }
  if (event.processing) {
    row.classList.add("is-processing");
  }

  const time = document.createElement("time");
  time.textContent = event.time;
  const message = document.createElement("span");
  message.className = "event-message";
  message.textContent = event.message;
  row.append(time, message);
  return row;
}

function renderFeed(serviceName) {
  const container = document.querySelector(`[data-feed="${serviceName}"]`);
  const limit = serviceName === "gateway" || serviceName === "registry" ? 2 : 3;
  container.replaceChildren();

  const events = services[serviceName].events.slice(0, limit);
  for (let index = 0; index < events.length; index++) {
    container.appendChild(createEventRow(events[index], index === 0));
  }
}

function renderServices() {
  const pair = document.getElementById("edge-pair");
  pair.classList.toggle("joined", services.gateway.running && services.registry.running);

  for (const serviceName of Object.keys(services)) {
    const service = services[serviceName];
    const light = document.querySelector(`[data-health="${serviceName}"]`);
    const activity = document.querySelector(`[data-activity="${serviceName}"]`);
    light.classList.toggle("dot-down", !service.running);
    activity.textContent = service.running ? service.activity : "Đã dừng";
  }
}

function nodeBounds(serviceName) {
  const node = document.getElementById(`node-${serviceName}`);
  const bounds = node.getBoundingClientRect();
  const diagramBounds = topology.getBoundingClientRect();
  return {
    left: bounds.left - diagramBounds.left,
    right: bounds.right - diagramBounds.left,
    top: bounds.top - diagramBounds.top,
    bottom: bounds.bottom - diagramBounds.top,
    centerX: bounds.left + bounds.width / 2 - diagramBounds.left,
    centerY: bounds.top + bounds.height / 2 - diagramBounds.top,
  };
}

function appendPath(container, pathData, linkName, registration = false) {
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", pathData);
  path.setAttribute("data-link", linkName);
  path.classList.add("connection");

  if (registration) {
    path.classList.add("registration-line");
    path.setAttribute("marker-end", "url(#registration-arrow)");
  } else {
    path.classList.add("business-line");
    path.setAttribute("marker-end", "url(#flow-arrow)");
  }
  container.appendChild(path);
}

function connectVertically(fromName, toName, linkName) {
  const from = nodeBounds(fromName);
  const to = nodeBounds(toName);
  const middleY = (from.bottom + to.top) / 2;
  const path = `M ${from.centerX} ${from.bottom + 2} V ${middleY} H ${to.centerX} V ${to.top - 7}`;
  appendPath(businessPaths, path, linkName);
}

function drawBusinessLinks() {
  connectVertically("client", "gateway", "client-gateway");
  connectVertically("gateway", "order", "gateway-order");

  const order = nodeBounds("order");
  const offsets = { pricing: -18, inventory: 0, payment: 18 };
  for (const targetName of ["pricing", "inventory", "payment"]) {
    const target = nodeBounds(targetName);
    const startY = order.centerY + offsets[targetName];
    const path = `M ${order.right + 2} ${startY} L ${target.left - 7} ${target.centerY}`;
    appendPath(businessPaths, path, `order-${targetName}`);
  }
}

function drawRegistrationLinks() {
  const registry = nodeBounds("registry");

  for (const serviceName of ["order", "pricing", "inventory", "payment"]) {
    if (!services[serviceName].registered) {
      continue;
    }

    const service = nodeBounds(serviceName);
    let path;
    if (serviceName === "order") {
      const startX = service.centerX + 27;
      path = `M ${startX} ${service.top - 4} C ${startX} ${service.top - 78}, ${registry.centerX} ${registry.bottom + 58}, ${registry.centerX} ${registry.bottom + 7}`;
    } else {
      const startY = service.top + 23;
      path = `M ${service.left - 4} ${startY} C ${service.left - 46} ${startY}, ${registry.right + 35} ${registry.centerY}, ${registry.right + 7} ${registry.centerY}`;
    }
    appendPath(registrationPaths, path, `${serviceName}-registry`, true);
  }
}

function drawConnections() {
  businessPaths.replaceChildren();
  registrationPaths.replaceChildren();
  if (window.innerWidth <= 650) {
    return;
  }
  drawRegistrationLinks();
  drawBusinessLinks();
}

for (const serviceName of Object.keys(services)) {
  renderFeed(serviceName);
}
renderServices();

const layoutObserver = new ResizeObserver(drawConnections);
layoutObserver.observe(topology);
window.addEventListener("resize", drawConnections);
document.fonts.ready.then(drawConnections);
requestAnimationFrame(drawConnections);
