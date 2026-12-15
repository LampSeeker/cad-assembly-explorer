const byId = id => document.getElementById(id);
const labels = {
  mechanical: "기구",
  electrical: "전기",
  clearance: "간격 측정",
  assembly: "조립 계층",
  dependency: "기능 의존성",
};
const palette = {
  mechanical: "#f3b38a",
  electrical: "#8edbdf",
  clearance: "#baadfc",
  assembly: "#8ba6bd",
  dependency: "#e7cd84",
};
const evidenceLabels = {
  CADGeometry: "FreeCAD 형상 측정",
  CADLabel: "CAD 객체 라벨",
  DesignIntent: "설계 의도",
  parentAssembly: "CAD 조립 구조",
  portOf: "온톨로지 포트 정의",
  requires: "기능 의존 모델",
  implementedBy: "기능 담당 부품",
};

function element(tag, value, cssClass) {
  const node = document.createElement(tag);
  if (value) node.textContent = value;
  if (cssClass) node.className = cssClass;
  return node;
}

export function createGraph({ getPart, labelPart, choosePart, request }) {
  const field = byId("graph-field");
  const graphPanel = byId("graph-panel");
  const graphNodes = byId("graph-nodes");
  const canvas = byId("graph-lines");
  const filter = byId("graph-filter");
  const previous = byId("graph-prev");
  const next = byId("graph-next");
  const showCad = byId("graph-show-cad");
  const status = byId("graph-status");
  const cadTab = byId("view-cad");
  const graphTab = byId("view-graph");
  let data;
  let requested = 0;
  let positions = new Map();
  let lastPart;

  function draw() {
    const { clientWidth: width, clientHeight: height } = field;
    if (!data || !width || !height) return;
    const density = Math.min(devicePixelRatio, 2);
    canvas.width = width * density;
    canvas.height = height * density;
    const ctx = canvas.getContext("2d");
    ctx.scale(density, density);
    const box = field.getBoundingClientRect();
    for (const [index, edge] of data.edges.entries()) {
      const source = positions.get(edge.source)?.getBoundingClientRect();
      const target = positions.get(edge.target)?.getBoundingClientRect();
      if (!source || !target) continue;
      const direction = (target.x + target.width / 2) > (source.x + source.width / 2) ? 1 : -1;
      const x0 = (direction > 0 ? source.right : source.left) - box.left;
      const x1 = (direction > 0 ? target.left : target.right) - box.left;
      const duplicate = data.edges.slice(0, index).filter(other => other.neighbor === edge.neighbor).length;
      const shift = duplicate ? (duplicate % 2 ? 4 : -4) * Math.ceil(duplicate / 2) : 0;
      const y0 = source.top + source.height / 2 - box.top + shift;
      const y1 = target.top + target.height / 2 - box.top + shift;
      const curve = Math.abs(x1 - x0) * .48;
      ctx.strokeStyle = palette[edge.category];
      ctx.fillStyle = palette[edge.category];
      ctx.globalAlpha = .76;
      ctx.lineWidth = 1.5;
      ctx.setLineDash(edge.category === "clearance" ? [5, 4] : []);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.bezierCurveTo(x0 + curve * direction, y0, x1 - curve * direction, y1, x1, y1);
      ctx.stroke();
      if (edge.directed !== false) {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x1 - direction * 7, y1 - 3.8);
        ctx.lineTo(x1 - direction * 7, y1 + 3.8);
        ctx.fill();
      }
    }
  }

  function render() {
    const nodes = [data.center, ...data.neighbors];
    const byUri = new Map(nodes.map(node => [node.id, node]));
    positions = new Map();
    graphNodes.replaceChildren();
    const sides = [data.neighbors.filter((_, i) => i % 2 === 0),
                   data.neighbors.filter((_, i) => i % 2 === 1)];
    const height = Math.max(306, Math.max(...sides.map(side => side.length)) * 68 + 28);
    field.style.height = height + "px";
    function addNode(node, x, y) {
      const button = element("button", "", "graph-node");
      button.type = "button";
      button.dataset.node = node.key;
      button.dataset.kind = node.kind;
      button.style.left = x + "%";
      button.style.top = y + "px";
      button.title = node.label;
      const type = node.type_label + (node.kind === "port" ? " · " + labelPart(node.part) : "");
      button.setAttribute("aria-label", type + " " + node.label);
      if (node.id === data.center.id) button.setAttribute("aria-current", "true");
      button.append(element("small", type), element("strong", node.label.split(" | ")[0]));
      if (node.id !== data.center.id) button.addEventListener("click", () => load(node.key, 0, true));
      graphNodes.append(button);
      positions.set(node.id, button);
    }
    addNode(data.center, 50, height / 2);
    sides.forEach((side, index) => side.forEach((node, row) =>
      addNode(node, index ? 84 : 16, height / 2 + (row - (side.length - 1) / 2) * 68)));
    const first = data.page * data.page_size + 1;
    status.textContent = data.total ? "연결 노드 " + data.total + "개 · " + first + "–" +
      (first + data.neighbors.length - 1) + " 표시" : "이 유형으로 연결된 노드가 없어.";
    previous.disabled = data.page === 0;
    next.disabled = first + data.neighbors.length > data.total;

    const inspector = byId("graph-inspector");
    inspector.replaceChildren(element("p", data.center.type_label, "graph-kind"),
      element("h3", data.center.label.split(" | ")[0]), element("p", data.center.key, "graph-key"));
    if (data.center.kind === "port") inspector.append(element("p", labelPart(data.center.part), "graph-key"));
    showCad.disabled = !data.center.part;
    const list = byId("graph-edges");
    list.replaceChildren();
    if (data.edges.length) list.append(element("h3", "연결 관계 · " + data.edges.length));
    for (const edge of data.edges) {
      const other = byUri.get(edge.neighbor);
      const towardCenter = edge.target === data.center.id;
      const arrow = edge.directed === false ? "↔" : towardCenter ? "←" : "→";
      const card = element("div", "", "graph-edge");
      card.dataset.category = edge.category;
      const follow = element("button", arrow + " " + other.label.split(" | ")[0]);
      follow.type = "button";
      follow.addEventListener("click", () => load(other.key, 0, true));
      card.append(element("small", labels[edge.category] + " · " + edge.label), follow);
      const evidence = evidenceLabels[edge.evidence.split(":").at(-1)];
      if (evidence) card.append(element("small", evidence));
      if (edge.distance_mm !== undefined) {
        card.append(element("small", edge.distance_mm.toFixed(3) + " mm · 겹침 " +
          edge.overlap_mm3.toFixed(3) + " mm³"));
      }
      for (const via of edge.via) {
        const link = element("button", "경유 · " + via.label, "graph-via");
        link.type = "button";
        link.addEventListener("click", () => load(via.key, 0, true));
        card.append(link);
      }
      list.append(card);
    }
    draw();
  }

  async function load(key, page = 0, focus = false) {
    const turn = ++requested;
    const params = new URLSearchParams({ node: key, category: filter.value, page });
    status.textContent = "관계 불러오는 중…";
    graphPanel.setAttribute("aria-busy", "true");
    try {
      const response = await request("/api/graph?" + params);
      if (turn !== requested) return;
      data = response;
      if (data.center.part) {
        lastPart = data.center.part;
        choosePart(lastPart);
      }
      render();
      if (focus) positions.get(data.center.id)?.focus({ preventScroll: true });
    } catch (error) {
      if (turn === requested) status.textContent = error.message;
    } finally {
      if (turn === requested) graphPanel.setAttribute("aria-busy", "false");
    }
  }

  function openGraph(key, category) {
    byId("workspace").hidden = true;
    graphPanel.hidden = false;
    cadTab.setAttribute("aria-pressed", "false");
    graphTab.setAttribute("aria-pressed", "true");
    const part = getPart();
    if (category) filter.value = category;
    load(key ?? (lastPart === part && data ? data.center.key : part));
  }
  function openCad() {
    graphPanel.hidden = true;
    byId("workspace").hidden = false;
    cadTab.setAttribute("aria-pressed", "true");
    graphTab.setAttribute("aria-pressed", "false");
  }

  graphTab.addEventListener("click", () => openGraph());
  cadTab.addEventListener("click", openCad);
  showCad.addEventListener("click", () => {
    if (!data?.center.part) return;
    choosePart(data.center.part);
    openCad();
    cadTab.focus();
  });
  filter.addEventListener("change", () => load(data?.center.key || getPart()));
  previous.addEventListener("click", () => { if (data && data.page) load(data.center.key, data.page - 1); });
  next.addEventListener("click", () => { if (data) load(data.center.key, data.page + 1); });
  new ResizeObserver(draw).observe(field);
  return { openGraph };
}
