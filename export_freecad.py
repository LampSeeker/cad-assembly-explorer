import gzip
import hashlib
import json
import re
from pathlib import Path

import FreeCAD as App


def export(project_dir, doc=None):
    project_dir = Path(project_dir)
    doc = doc or App.ActiveDocument
    root = doc.getObject("SPEAR_Drone")
    ontology = (project_dir / "data" / "ontology.ttl").read_text(encoding="utf-8")
    expected_doc = re.search(r's:currentSnapshot a s:Snapshot\s*;\s*s:cadDocument "([^"]+)"', ontology)[1]
    if doc.Name != expected_doc or root is None:
        raise ValueError(f"Expected {expected_doc} with a SPEAR_Drone assembly")
    definitions = [
        (match[1], re.search(r"s:shapeDefinition f:(\w+)", block)[1])
        for block in ontology.split("\n\n")
        if (match := re.match(r"o:(\w+) a s:Occurrence\b", block))
    ]
    if not definitions:
        raise ValueError("No occurrences in data/ontology.ttl")
    deflection_mm = 0.08
    meshes = {}
    occurrences = {}
    for name, definition in definitions:
        obj = doc.getObject(name)
        placed = obj.Shape.copy()
        pose = placed.Placement
        parent = obj.getParentGeoFeatureGroup()
        while parent and parent != root:
            pose = parent.Placement.multiply(pose)
            parent = parent.getParentGeoFeatureGroup()
        if parent != root:
            raise ValueError(f"{name} is outside SPEAR_Drone")
        placed.Placement = App.Placement()
        box = placed.BoundBox
        bounds = [box.XMin, box.XMax, box.YMin, box.YMax, box.ZMin, box.ZMax]
        key = hashlib.sha256(json.dumps([definition, [round(v, 4) + 0.0 for v in bounds]]).encode()).hexdigest()
        if key not in meshes:
            vertices, faces = placed.tessellate(deflection_mm)
            if not faces:
                raise ValueError(f"No triangle mesh for {name}")
            meshes[key] = {
                "vertices": [[round(c, 5) for c in v] for v in vertices],
                "faces": [list(face) for face in faces],
            }
        occurrences[name] = {
            "mesh": key,
            "position": list(pose.Base),
            "rotation": list(pose.Rotation.Q),
        }
    payload = {
        "unit": "mm",
        "document": doc.Name,
        "frame": root.Name,
        "deflection_mm": deflection_mm,
        "meshes": meshes,
        "occurrences": occurrences,
    }
    output = project_dir / "data" / "scene.json.gz"
    temporary = output.with_suffix(".tmp")
    with temporary.open("wb") as stream:
        stream.write(gzip.compress(json.dumps(payload, separators=(",", ":")).encode(), mtime=0))
    temporary.replace(output)
    print(f"{len(occurrences)} occurrences, {len(meshes)} meshes, {output.stat().st_size:,} bytes")


if __name__ == "__main__":
    export(Path(__file__).resolve().parent)
