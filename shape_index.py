import sqlite3
from contextlib import closing

import numpy as np
import sqlite_vec


BINS = 16
DIMENSIONS = BINS * 2 + 3


def distribution(values, maximum):
    positions = np.clip(values / maximum * (BINS - 1), 0, BINS - 1)
    lower = positions.astype(int)
    upper = np.minimum(lower + 1, BINS - 1)
    fraction = positions - lower
    counts = np.bincount(lower, 1 - fraction, minlength=BINS)
    counts += np.bincount(upper, fraction, minlength=BINS)
    return np.sqrt(counts / len(values))


def describe_mesh(vertices, faces):
    triangles = np.asarray(vertices, dtype=np.float64)[faces]
    areas = np.linalg.norm(
        np.cross(triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0]), axis=1
    )
    total = areas.sum()
    if not np.isfinite(total) or total <= 0:
        raise ValueError("A shape descriptor requires a mesh with positive surface area")
    generator = np.random.default_rng(42)
    sampled = triangles[generator.choice(len(triangles), 4096, p=areas / total)]
    u, v = generator.random((2, len(sampled)))
    root = np.sqrt(u)
    weights = np.column_stack((1 - root, root * (1 - v), root * v))
    points = np.einsum("ni,nij->nj", weights, sampled)
    points -= points.mean(axis=0)
    scale = np.sqrt(np.mean(np.sum(points ** 2, axis=1)))
    points /= scale
    radii = np.linalg.norm(points, axis=1)
    first, second = np.split(points, 2)
    distances = np.linalg.norm(first - second, axis=1)
    eigenvalues = np.linalg.eigvalsh(points.T @ points / len(points))
    vector = np.concatenate((distribution(radii, 3), distribution(distances, 4), eigenvalues))
    return vector.astype("<f4"), float(scale)


class ShapeIndex:
    def __init__(self, path, scene):
        self.path = path
        self.instances = scene["occurrences"]
        self.parts_by_mesh = {}
        for name, occurrence in sorted(self.instances.items()):
            self.parts_by_mesh.setdefault(occurrence["mesh"], []).append(name)
        rows = []
        for mesh_id, mesh in sorted(scene["meshes"].items()):
            vector, scale = describe_mesh(mesh["vertices"], mesh["faces"])
            rows.append((mesh_id, vector.tobytes(), scale))
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("DROP TABLE IF EXISTS shapes")
            db.execute(f"""CREATE VIRTUAL TABLE shapes USING vec0(
                mesh_id TEXT PRIMARY KEY, embedding float[{DIMENSIONS}], scale_mm FLOAT
            )""")
            db.executemany("INSERT INTO shapes VALUES (?, ?, ?)", rows)

    def connect(self):
        db = sqlite3.connect(self.path)
        try:
            db.enable_load_extension(True)
            sqlite_vec.load(db)
            db.enable_load_extension(False)
            return db
        except Exception:
            db.close()
            raise

    def search(self, name, similar_size=False, limit=6):
        mesh_id = self.instances[name]["mesh"]
        with closing(self.connect()) as db:
            query, scale = db.execute(
                "SELECT embedding, scale_mm FROM shapes WHERE mesh_id = ?", (mesh_id,)
            ).fetchone()
            bounds = (scale * .75, scale * 1.25) if similar_size else (0, float("inf"))
            rows = db.execute(
                """SELECT mesh_id, distance, scale_mm FROM shapes
                   WHERE embedding MATCH ? AND k = ? AND scale_mm >= ? AND scale_mm <= ?
                   ORDER BY distance""",
                (query, limit + 1, *bounds),
            ).fetchall()
        matches = sorted((distance, key, size) for key, distance, size in rows if key != mesh_id)
        return {
            "part": name,
            "scale_mm": scale,
            "shared_mesh": [part for part in self.parts_by_mesh[mesh_id] if part != name],
            "matches": [
                {"mesh_id": key, "distance": distance, "scale_mm": size, "parts": self.parts_by_mesh[key]}
                for distance, key, size in matches[:limit]
            ],
        }
