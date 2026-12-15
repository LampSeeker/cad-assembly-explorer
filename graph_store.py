import json
import sqlite3
from contextlib import closing

from rdflib import Namespace, RDF, RDFS

S = Namespace("urn:spear:cad:ontology:")
CATEGORIES = ("all", "mechanical", "electrical", "clearance", "assembly", "dependency")
PAGE_SIZE = 10
OCCURRENCE_TYPES = {
    "CircuitBoard": "기판",
    "Connector": "커넥터",
    "DockContact": "충전 접점",
    "Fastener": "체결 부품",
    "WireRoute": "배선 경로",
    "MechanicalPart": "기구 부품",
}
NEIGHBORS = """
    SELECT *, target AS neighbor FROM edges
      WHERE source = :node AND (:category = 'all' OR category = :category)
    UNION ALL
    SELECT *, source AS neighbor FROM edges
      WHERE target = :node AND source <> :node AND (:category = 'all' OR category = :category)
"""


class RelationStore:
    def __init__(self, path, graph):
        self.path = path
        nodes = {}
        for node_type, kind, label in ((S.Assembly, "assembly", "조립체"),
                                       (S.Occurrence, "part", "부품"), (S.Port, "port", "포트"),
                                       (S.Function, "function", "기능")):
            for node in graph.subjects(RDF.type, node_type):
                key = str(node).rsplit(":", 1)[-1]
                name = str(graph.value(node, RDFS.label, default=key))
                owner = graph.value(node, S.portOf) if kind == "port" else node if kind == "part" else None
                subtypes = {str(value).rsplit(":", 1)[-1] for value in graph.objects(node, RDF.type)}
                type_label = next((text for kind_id, text in OCCURRENCE_TYPES.items() if kind_id in subtypes), label)
                nodes[str(node)] = (str(node), key, name, kind, type_label,
                                    str(owner).rsplit(":", 1)[-1] if owner is not None else None)

        edges = []
        for relation_type in (S.Relation, S.ClearanceMeasurement):
            for record in graph.subjects(RDF.type, relation_type):
                source = str(graph.value(record, S.subject))
                target = str(graph.value(record, S.object))
                predicate = graph.value(record, S.kind)
                category = "mechanical"
                meta = {"via": [str(node) for node in graph.objects(record, S.via)],
                        "directed": relation_type != S.ClearanceMeasurement
                        and predicate not in (S.hasConnection, S.matesWith)}
                if relation_type == S.ClearanceMeasurement:
                    category = "clearance"
                    meta["distance_mm"] = float(graph.value(record, S.distanceMm))
                    meta["overlap_mm3"] = float(graph.value(record, S.overlapMm3))
                elif predicate in (S.connectsSignal, S.supplies, S.hasConnection):
                    category = "electrical"
                edges.append((str(record), source, target, category,
                              str(graph.value(predicate, RDFS.label)), str(graph.value(record, S.evidence)),
                              json.dumps(meta)))
                if category == "electrical":
                    for wire in graph.objects(record, S.via):
                        if (wire, RDF.type, S.WireRoute) in graph:
                            origin = json.dumps({"assertion": str(record), "directed": meta["directed"]})
                            evidence = str(graph.value(record, S.evidence))
                            edges.extend([
                                (f"{record}#{wire}:from", source, str(wire), category, "배선 경로", evidence, origin),
                                (f"{record}#{wire}:to", str(wire), target, category, "배선 경로", evidence, origin),
                            ])

        for predicate, label, category in ((S.parentAssembly, "상위 조립체", "assembly"),
                                            (S.portOf, "소속 부품", "electrical"),
                                            (S.implementedBy, "기능 담당", "dependency")):
            for child, parent in graph.subject_objects(predicate):
                edges.append((f"{child}#{predicate}:{parent}", str(child), str(parent), category, label,
                              str(predicate), "{}"))
        for dependent, prerequisite in graph.subject_objects(S.requires):
            edges.append((f"{dependent}#requires:{prerequisite}", str(prerequisite), str(dependent),
                          "dependency", "필수 의존성", str(S.requires), "{}"))

        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("PRAGMA foreign_keys = ON")
            db.executescript("""
                CREATE TABLE IF NOT EXISTS nodes (
                    id TEXT PRIMARY KEY, key TEXT NOT NULL UNIQUE, label TEXT NOT NULL,
                    kind TEXT NOT NULL, type_label TEXT NOT NULL, part TEXT
                );
                CREATE TABLE IF NOT EXISTS edges (
                    id TEXT PRIMARY KEY, source TEXT NOT NULL REFERENCES nodes(id),
                    target TEXT NOT NULL REFERENCES nodes(id), category TEXT NOT NULL,
                    label TEXT NOT NULL, evidence TEXT NOT NULL, metadata TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS edges_from ON edges(source, category);
                CREATE INDEX IF NOT EXISTS edges_to ON edges(target, category);
            """)
            db.execute("DELETE FROM edges")
            db.execute("DELETE FROM nodes")
            db.executemany("INSERT INTO nodes VALUES (?, ?, ?, ?, ?, ?)", nodes.values())
            db.executemany("INSERT INTO edges VALUES (?, ?, ?, ?, ?, ?, ?)", edges)

    def neighborhood(self, node, category="all", page=0):
        if category not in CATEGORIES or not 0 <= page <= 1000:
            raise ValueError("관계 종류나 페이지 번호가 올바르지 않아.")
        with closing(sqlite3.connect(self.path)) as db:
            db.row_factory = sqlite3.Row
            center = db.execute("SELECT * FROM nodes WHERE key = ?", (node,)).fetchone()
            if center is None:
                return None
            params = {"node": center["id"], "category": category}
            rows = db.execute(
                f"""WITH incident AS ({NEIGHBORS})
                    SELECT n.*, MIN(CASE e.category WHEN 'assembly' THEN 1 ELSE 0 END) AS priority
                    FROM incident e JOIN nodes n ON n.id = e.neighbor
                    GROUP BY n.id ORDER BY priority, n.label COLLATE NOCASE, n.key""", params
            ).fetchall()
            offset = min(page * PAGE_SIZE, max(0, (len(rows) - 1) // PAGE_SIZE * PAGE_SIZE))
            visible = rows[offset:offset + PAGE_SIZE]
            keys = {row["id"] for row in visible}
            edges = []
            for row in db.execute(f"SELECT * FROM ({NEIGHBORS}) ORDER BY label, id", params):
                if row["neighbor"] not in keys:
                    continue
                edge = dict(row)
                edge.update(json.loads(edge.pop("metadata")))
                edge["via"] = [
                    {"key": via["key"], "label": via["label"]}
                    for uri in edge.get("via", [])
                    if (via := db.execute("SELECT key, label FROM nodes WHERE id = ?", (uri,)).fetchone())
                ]
                edges.append(edge)
            return {"center": dict(center), "neighbors": [dict(row) for row in visible],
                    "edges": edges, "total": len(rows), "page": offset // PAGE_SIZE, "page_size": PAGE_SIZE}
