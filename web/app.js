import * as THREE from "three";
import { OrbitControls } from "/OrbitControls.js";
import { createGraph } from "/graph.js";

const byId = id => document.getElementById(id);
const form = byId("ask");
const partSelect = byId("part");
const question = byId("question");
const result = byId("result");
let parts = {};
let view;

function element(tag, value, cssClass) {
  const node = document.createElement(tag);
  if (value) node.textContent = value;
  if (cssClass) node.className = cssClass;
  return node;
}

function partName(id) {
  return parts[id]?.label.split(" | ")[0] || id;
}

async function jsonRequest(url, options) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "요청을 처리하지 못했어.");
  return data;
}

function buildView(data) {
  const host = byId("viewport");
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  host.append(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 1, 3000);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, renderer.domElement);
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  controls.enableDamping = !reducedMotion.matches;
  scene.add(new THREE.HemisphereLight(0xe8f8ff, 0x62758a, 2.9));
  const light = new THREE.DirectionalLight(0xffffff, 2);
  light.position.set(40, -180, 200);
  scene.add(light);
  const shells = new Set(["SideSlopesUnified", "UpperCoverSmoothTail270", "InternalWallInsideSides", "BatteryHatchCentre270"]);
  const meshes = new Map();
  const objects = new Map();
  for (const [key, mesh] of Object.entries(data.meshes)) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(mesh.vertices.flat(), 3));
    geometry.setIndex(mesh.faces.flat());
    geometry.computeVertexNormals();
    meshes.set(key, geometry);
  }
  const model = new THREE.Group();
  for (const [id, pose] of Object.entries(data.occurrences)) {
    const types = parts[id].types;
    const color = shells.has(id) ? 0xa4bed9 :
      id === "Battery" ? 0x8c9d54 :
        types.includes("CircuitBoard") ? 0x55b3a7 :
          types.includes("WireRoute") ? 0xc18e61 :
            types.includes("Fastener") ? 0x9bb5c3 : 0x597787;
    const material = new THREE.MeshStandardMaterial({
      color, side: THREE.DoubleSide, roughness: .82,
      transparent: shells.has(id), opacity: shells.has(id) ? .23 : 1,
      depthWrite: !shells.has(id)
    });
    const object = new THREE.Mesh(meshes.get(pose.mesh), material);
    object.position.fromArray(pose.position);
    object.quaternion.fromArray(pose.rotation);
    object.userData = { id, color, z: pose.position[2] };
    model.add(object);
    objects.set(id, object);
  }
  scene.add(model);
  const bounds = new THREE.Box3().setFromObject(model);
  const center = bounds.getCenter(new THREE.Vector3());
  const direction = new THREE.Vector3(165, -315, 220).normalize();
  const right = new THREE.Vector3().crossVectors(camera.up, direction).normalize();
  const up = new THREE.Vector3().crossVectors(direction, right);
  const halfExtent = bounds.getSize(new THREE.Vector3()).multiplyScalar(.5);
  const selectionBox = new THREE.BoxHelper(objects.get("XiaoBoard"), 0x91f7d8);
  selectionBox.material.depthTest = false;
  selectionBox.renderOrder = 2;
  scene.add(selectionBox);
  const faultColors = new Map();
  let faultSource;
  const faultRed = new THREE.Color(0xff3535);
  const faultGlow = new THREE.Color(0xb21c29);

  function paintFault(object, intensity) {
    const { material, userData } = object;
    const selected = userData.id === faultSource;
    material.color.setHex(selected ? 0x91f7d8 : userData.color).lerp(faultRed, intensity);
    material.emissive.setHex(selected ? 0x1c513e : 0).lerp(faultGlow, intensity);
    if (material.transparent) material.opacity = .19 + .33 * intensity;
    if (selected) selectionBox.material.color.setHex(0x91f7d8).lerp(faultRed, intensity);
  }
  function reset() {
    const vertical = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * .85;
    const horizontal = vertical * camera.aspect;
    let distance = 0;
    for (const x of [-halfExtent.x, halfExtent.x]) {
      for (const y of [-halfExtent.y, halfExtent.y]) {
        for (const z of [-halfExtent.z, halfExtent.z]) {
          const corner = new THREE.Vector3(x, y, z);
          const fit = Math.max(Math.abs(corner.dot(right)) / horizontal, Math.abs(corner.dot(up)) / vertical);
          distance = Math.max(distance, corner.dot(direction) + fit);
        }
      }
    }
    controls.target.copy(center);
    camera.position.copy(center).addScaledVector(direction, distance);
    controls.update();
  }
  reset();
  const pick = new THREE.Raycaster();
  let down;
  renderer.domElement.addEventListener("pointerdown", event => { down = [event.clientX, event.clientY]; });
  renderer.domElement.addEventListener("pointerup", event => {
    if (!down || Math.hypot(event.clientX - down[0], event.clientY - down[1]) > 4) return;
    const rect = renderer.domElement.getBoundingClientRect();
    pick.setFromCamera(new THREE.Vector2(
      (event.clientX - rect.left) / rect.width * 2 - 1,
      1 - (event.clientY - rect.top) / rect.height * 2
    ), camera);
    const hit = pick.intersectObjects(model.children).find(item => !shells.has(item.object.userData.id));
    if (hit) {
      partSelect.value = hit.object.userData.id;
      selectPart();
    }
  });
  new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = host;
    if (!height || !width) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
    reset();
  }).observe(host);
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    for (const [part, transition] of faultColors) {
      if (transition.from === transition.to) continue;
      const fraction = Math.min(1, (now - transition.start) / 440);
      const ease = fraction * fraction * (3 - 2 * fraction);
      transition.current = THREE.MathUtils.lerp(transition.from, transition.to, ease);
      paintFault(objects.get(part), transition.current);
      if (fraction === 1) transition.from = transition.to;
    }
    controls.update();
    renderer.render(scene, camera);
  });
  byId("reset").addEventListener("click", reset);
  byId("viewer-status").hidden = true;
  function apply(id, highlights, delta = 0) {
    faultSource = undefined;
    faultColors.clear();
    selectionBox.material.color.setHex(0x91f7d8);
    const marked = new Set(highlights);
    for (const [name, object] of objects) {
      const { material, userData } = object;
      object.position.z = userData.z + (name === id ? delta : 0);
      const selected = name === id;
      material.color.setHex(selected ? 0x91f7d8 : marked.has(name) ? 0xffb884 : userData.color);
      material.emissive.setHex(selected ? 0x1c513e : 0);
      if (material.transparent) material.opacity = marked.has(name) ? .26 : .19;
    }
    selectionBox.visible = !shells.has(id);
    selectionBox.setFromObject(objects.get(id));
    byId("selection").textContent = partName(id) + (delta ? " · Z " + (delta > 0 ? "+" : "") + delta + " mm" : "");
  }
  return {
    apply,
    applyFault(id, affected, animate) {
      if (faultSource !== id) {
        apply(id, []);
        faultSource = id;
      }
      const now = performance.now();
      for (const part of new Set([...faultColors.keys(), ...affected])) {
        const object = objects.get(part);
        if (!object) continue;
        const previous = faultColors.get(part);
        const to = affected.has(part) ? 1 : 0;
        if (animate && !reducedMotion.matches && previous?.to === to) continue;
        const from = animate && !reducedMotion.matches ? previous?.current ?? 0 : to;
        faultColors.set(part, { from, to, current: from, start: now });
        paintFault(object, from);
      }
    },
  };
}

function selectPart() {
  stopPlayback();
  view?.apply(partSelect.value, [partSelect.value]);
  byId("selection").textContent = partName(partSelect.value);
}

function render(data) {
  if (data.fault) {
    showFault(data.fault, result);
    return;
  }
  const labels = { spatial: "FCL 형상 계산", ontology: "온톨로지 조회", retrieval: "설계 기록 검색" };
  result.replaceChildren(element("h2", labels[data.mode]), element("p", data.answer, "answer"));
  if (data.scope) result.append(element("p", data.scope, "meta"));
  if (data.measurements) {
    if (data.measurements.length) {
      const table = element("table");
      const headers = table.createTHead().insertRow();
      for (const title of ["주변 부품", "이동 전", "이동 후"]) headers.append(element("th", title));
      const body = table.createTBody();
      for (const [index, row] of data.measurements.entries()) {
        const line = body.insertRow();
        if (index === 0 && data.highlight.includes(row.id)) line.className = "focus-row";
        line.append(element("td", partName(row.id)));
        for (const value of [row.before, row.after]) {
          line.append(element("td", value.collision ? "교차" : value.gap_mm.toFixed(3) + " mm", value.collision ? "conflict" : ""));
        }
      }
      const details = element("details");
      details.open = true;
      details.append(element("summary", "주변 부품 " + data.measurements.length + "개"), table);
      result.append(details);
    }
  }
  if (data.relations?.length) {
    const details = element("details");
    details.open = data.mode === "ontology";
    details.append(element("summary", "온톨로지 관계 " + data.relations.length + "건"));
    for (const row of data.relations) {
      const record = element("div", "", "record");
      record.append(element("strong", row.kind), element("p", row.from + " → " + row.to));
      if (row.via.length) record.append(element("small", row.via.join(" · ")));
      record.append(element("small", row.source));
      details.append(record);
    }
    result.append(details);
  }
  if (data.evidence.length) {
    const details = element("details");
    details.open = data.mode === "retrieval";
    details.append(element("summary", "근거 문서 " + data.evidence.length + "건"));
    for (const entry of data.evidence) {
      const record = element("div", "", "record");
      record.append(element("strong", "[" + entry.id + "] " + entry.title),
        element("p", entry.text), element("small", entry.source));
      details.append(record);
    }
    result.append(details);
  }
  partSelect.value = data.part;
  view?.apply(data.part, data.highlight, data.delta_mm);
}

async function submit(event) {
  event?.preventDefault();
  const button = byId("submit");
  if (button.disabled || !form.reportValidity()) return;
  button.disabled = true;
  result.setAttribute("aria-busy", "true");
  try {
    const data = await jsonRequest("/api/query", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: question.value, part: partSelect.value })
    });
    render(data);
  } catch (error) {
    result.replaceChildren(element("p", error.message, "error"));
  } finally {
    result.setAttribute("aria-busy", "false");
    button.disabled = false;
  }
}

form.addEventListener("submit", submit);
partSelect.addEventListener("change", selectPart);
function choosePart(id) {
  if (!parts[id] || partSelect.value === id) return;
  partSelect.value = id;
  if ([...document.querySelectorAll("[data-question]")].some(button => button.dataset.question === question.value)) {
    question.value = "선택한 부품의 체결 관계는?";
  }
  selectPart();
}

const relationGraph = createGraph({
  getPart: () => partSelect.value,
  labelPart: partName,
  request: jsonRequest,
  choosePart
});

function showFault(data, output) {
  output.replaceChildren(element("h3", data.label), element("p", data.assumption, "meta"));
  output.append(element("p", "모델상 영향 기능 " + data.impacts.length + "개", "meta"));
  const source = element("button", "고장 시작점 그래프");
  source.type = "button";
  source.addEventListener("click", () => relationGraph.openGraph(data.source_id, "dependency"));
  output.append(source);
  for (const impact of data.impacts) {
    const row = element("div", "", "shape-match");
    row.append(element("strong", impact.level + " · " + impact.label),
      element("p", impact.path.join(" → "), "meta"));
    if (impact.evidence.length) {
      row.append(element("p", "CAD 관계 근거 · " + impact.evidence.map(uri => uri.split(":").at(-1)).join(", "), "meta"));
    }
    const graph = element("button", "기능 그래프");
    graph.type = "button";
    graph.setAttribute("aria-label", impact.label + " 기능 그래프");
    graph.addEventListener("click", () => relationGraph.openGraph(impact.id, "dependency"));
    row.append(graph);
    output.append(row);
  }
  choosePart(data.source_part);
  view?.apply(data.source_part, [...new Set(data.impacts.flatMap(impact => impact.parts))]);
}

const faultPicker = byId("fault-scenario");
const faultButton = byId("fault-submit");
const simulateButton = byId("fault-simulate");
const timelineOutput = byId("fault-timeline");
const timelineControls = byId("fault-transport");
let stopPlayback = () => {};

function clearTimeline() {
  stopPlayback();
  timelineControls.hidden = true;
  timelineControls.replaceChildren();
  timelineOutput.replaceChildren();
  selectPart();
}

function renderTimeline(data) {
  const { frames, functions, fault_step } = data.timeline;
  const summary = element("p", "", "meta");
  const slider = element("input");
  slider.type = "range";
  slider.min = 0;
  slider.max = frames.length - 1;
  slider.value = 0;
  slider.setAttribute("aria-label", "시뮬레이션 단계");
  const play = element("button", "재생");
  play.type = "button";
  const states = element("ul", "", "simulation-states");
  let timer;
  stopPlayback = () => {
    clearInterval(timer);
    timer = undefined;
    play.textContent = "재생";
  };

  function seek(index, animate = false) {
    slider.value = index;
    const frame = frames[index];
    const failed = new Set(frame.failed);
    summary.textContent = frame.step + " / " + frames.at(-1).step + " 단계 · " +
      (frame.source_failed ? "고장 주입됨" : "고장 주입 전");
    states.replaceChildren(...functions.map(fn => {
      const item = element("li", fn.label + " · " + (failed.has(fn.id) ? "영향 있음" : "정상"));
      item.classList.toggle("conflict", failed.has(fn.id));
      return item;
    }));
    const affected = new Set(data.impacts.filter(impact => failed.has(impact.id)).flatMap(impact => impact.parts));
    if (frame.source_failed) affected.add(data.source_part);
    view?.applyFault(data.source_part, affected, animate);
  }

  slider.addEventListener("input", () => {
    stopPlayback();
    seek(Number(slider.value));
  });
  play.addEventListener("click", () => {
    if (timer !== undefined) {
      stopPlayback();
      return;
    }
    if (Number(slider.value) === frames.length - 1) seek(0);
    play.textContent = "일시 정지";
    timer = setInterval(() => {
      const next = Number(slider.value) + 1;
      seek(next, true);
      if (next === frames.length - 1) stopPlayback();
    }, 650);
  });
  timelineOutput.replaceChildren(
    element("h3", "fmdtools 고장 시뮬레이션"),
    element("p", fault_step + "단계에서 고장 주입 · 의존 관계 하나당 모델 단계 하나를 가정해. 단계는 실측 시간이 아니야.", "meta"),
    states
  );
  timelineControls.replaceChildren(play, slider, summary);
  timelineControls.hidden = false;
  seek(0);
  byId("viewport").scrollIntoView({ block: "nearest", behavior: "instant" });
}

faultPicker.addEventListener("change", () => {
  clearTimeline();
  byId("fault-results").replaceChildren();
});
byId("view-graph").addEventListener("click", () => stopPlayback());
byId("fault-results").addEventListener("click", () => stopPlayback());
form.addEventListener("submit", () => stopPlayback());
byId("shape-search").addEventListener("submit", () => stopPlayback());
jsonRequest("/api/faults").then(options => {
  faultPicker.replaceChildren(...options.map(scenario => new Option(scenario.label, scenario.id)));
  faultButton.disabled = false;
  simulateButton.disabled = false;
}).catch(error => { byId("fault-results").textContent = error.message; });
async function runFault(simulate) {
  const output = byId("fault-results");
  const step = byId("fault-step");
  if (simulate && !step.reportValidity()) return;
  clearTimeline();
  faultPicker.disabled = true;
  faultButton.disabled = true;
  simulateButton.disabled = true;
  try {
    const params = new URLSearchParams({ scenario: faultPicker.value });
    if (simulate) params.set("step", step.value);
    const data = await jsonRequest("/api/faults?" + params);
    showFault(data, output);
    if (data.timeline) renderTimeline(data);
  } catch (error) {
    output.textContent = error.message;
  } finally {
    faultPicker.disabled = false;
    faultButton.disabled = false;
    simulateButton.disabled = false;
  }
}
byId("fault-form").addEventListener("submit", event => {
  event.preventDefault();
  runFault(false);
});
simulateButton.addEventListener("click", () => runFault(true));

function shapeRow(ids, title) {
  const row = element("div", "", "shape-match");
  row.append(element("strong", title));
  for (const id of ids) {
    const controls = element("div", "", "shape-actions");
    const select = element("button", partName(id));
    select.type = "button";
    select.addEventListener("click", () => choosePart(id));
    const graph = element("button", "관계");
    graph.type = "button";
    graph.setAttribute("aria-label", partName(id) + " 관계 그래프");
    graph.addEventListener("click", () => {
      choosePart(id);
      relationGraph.openGraph(id);
    });
    controls.append(select, graph);
    row.append(controls);
  }
  return row;
}

byId("shape-search").addEventListener("submit", async event => {
  event.preventDefault();
  const output = byId("shape-results");
  const button = byId("shape-submit");
  const params = new URLSearchParams({
    part: partSelect.value,
    size: byId("shape-size").checked ? "similar" : "any"
  });
  button.disabled = true;
  output.textContent = "형상 벡터 검색 중…";
  try {
    const data = await jsonRequest("/api/shapes?" + params);
    output.replaceChildren(element("p", "검색 기준 · " + partName(data.part), "meta"));
    if (data.shared_mesh.length) output.append(shapeRow(data.shared_mesh, "같은 메시를 쓰는 배치"));
    for (const match of data.matches) {
      output.append(shapeRow(match.parts, "벡터 거리 " + match.distance.toFixed(3) +
        " · 표면 반경 RMS " + match.scale_mm.toFixed(1) + " mm"));
    }
    if (!data.matches.length) output.append(element("p", "조건에 맞는 다른 형상이 없어.", "meta"));
  } catch (error) {
    output.replaceChildren(element("p", error.message, "error"));
  } finally {
    button.disabled = false;
  }
});
for (const button of document.querySelectorAll("[data-question]")) {
  button.addEventListener("click", () => {
    question.value = button.dataset.question;
    submit();
  });
}
try {
  parts = await jsonRequest("/api/parts");
  const options = Object.keys(parts).sort((a, b) => partName(a).localeCompare(partName(b)));
  partSelect.replaceChildren(...options.map(id => new Option(partName(id), id)));
  partSelect.value = "XiaoBoard";
  const data = await jsonRequest("/api/scene");
  byId("counts").textContent = options.length + "개 부품 · " + Object.keys(data.meshes).length + "개 메시";
  try {
    view = buildView(data);
    selectPart();
  } catch {
    byId("viewer-status").textContent = "이 브라우저에서 WebGL을 사용할 수 없어. 질의는 계속 사용할 수 있어.";
  }
  await submit();
} catch (error) {
  result.replaceChildren(element("p", error.message, "error"));
  result.setAttribute("aria-busy", "false");
  byId("viewer-status").textContent = "조립체를 불러오지 못했어.";
}
