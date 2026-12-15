import io
import json
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app import DATA, Assembly, summarize_evidence
from fault_simulation import simulate_fault


class DemoTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temporary = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temporary.cleanup)
        fixture = Path(temporary.name)
        for filename in ("ontology.ttl", "faults.ttl", "scene.json.gz", "passages.json"):
            shutil.copyfile(DATA / filename, fixture / filename)
        cls.assembly = Assembly(fixture)

    def ask(self, question):
        return self.assembly.answer(question, "XiaoBoard")

    def test_mounting_and_uart_are_grounded_in_graph(self):
        mounting = self.ask("XIAO는 어디에 고정돼 있어?")
        self.assertEqual(mounting["mode"], "ontology")
        self.assertEqual(len(mounting["relations"]), 4)
        self.assertIn("InternalWallInsideSides", mounting["highlight"])
        uart = self.ask("XIAO UART 배선은?")
        rows = [(row["from"], row["to"]) for row in uart["relations"]]
        self.assertTrue(any(a.endswith("UART1_T1") and b.endswith("D2") for a, b in rows))

    def test_search_cites_design_record(self):
        answer = self.ask("왜 XIAO를 후방 상부에 배치했어?")
        self.assertEqual(answer["mode"], "retrieval")
        self.assertIn("[D01]", answer["answer"])
        self.assertEqual(answer["evidence"][0]["id"], "D01")

    def test_fmdtools_timeline_respects_injection_step_and_dependency_order(self):
        analysis = self.assembly.faults
        for scenario in analysis.scenarios:
            with self.subTest(scenario=scenario):
                frames = simulate_fault(analysis, scenario, 5)["frames"]
                self.assertFalse(frames[4]["source_failed"])
                self.assertTrue(frames[5]["source_failed"])
                self.assertEqual(frames[5]["failed"], [])
                self.assertEqual(set(frames[-1]["failed"]),
                                 {row["id"] for row in analysis.run(scenario)["impacts"]})
        frames = simulate_fault(analysis, "Aio5vLost", 2)["frames"]
        self.assertEqual(frames[3]["failed"], ["XiaoPower"])
        self.assertNotIn("MspExchange", frames[4]["failed"])
        self.assertIn("MspExchange", frames[5]["failed"])

    def test_fault_propagates_only_through_declared_function_dependencies(self):
        power = self.ask("AIO의 5V 출력이 끊기면 어떤 기능에 영향을 줘?")
        self.assertEqual(power["mode"], "fault")
        self.assertEqual(
            {impact["id"] for impact in power["fault"]["impacts"]},
            {"XiaoPower", "XiaoReceive", "XiaoTransmit", "MspExchange"},
        )
        rx = self.assembly.faults.run("UartRxOpen")
        self.assertEqual([row["id"] for row in rx["impacts"]], ["XiaoReceive", "MspExchange"])
        self.assertEqual(len(rx["impacts"][1]["path"]), 3)
        graph = self.assembly.relations.neighborhood("MspExchange", "dependency")
        self.assertIn("XiaoReceive", {node["key"] for node in graph["neighbors"]})

    def test_shape_search_finds_arms_and_shared_fastener_occurrences(self):
        arm = self.assembly.shapes.search("PLayoutStoredArm1", similar_size=True)
        self.assertEqual(
            {match["parts"][0] for match in arm["matches"][:3]},
            {"PLayoutStoredArm2", "PLayoutStoredArm3", "PLayoutStoredArm4"},
        )
        for match in arm["matches"]:
            self.assertLessEqual(abs(match["scale_mm"] / arm["scale_mm"] - 1), .25)
            self.assertNotIn("PLayoutStoredArm1", match["parts"])
        screw = self.assembly.shapes.search("XiaoRearMountScrew1")
        self.assertIn("XiaoRearMountScrew2", screw["shared_mesh"])
        self.assertTrue(all("XiaoRearMountScrew2" not in match["parts"] for match in screw["matches"]))

    def test_graph_neighborhood_supports_navigation_and_filters(self):
        store = self.assembly.relations
        mounting = store.neighborhood("XiaoBoard", "mechanical")
        self.assertIn("XiaoRetainingRail1", {node["key"] for node in mounting["neighbors"]})
        self.assertEqual({edge["category"] for edge in mounting["edges"]}, {"mechanical"})
        port = store.neighborhood("XiaoBoard_D2", "electrical")
        neighbors = {node["key"] for node in port["neighbors"]}
        self.assertTrue({"XiaoBoard", "FlightControllerAIO_UART1_T1", "Wire_XIAO_RX"} <= neighbors)
        wire = store.neighborhood("Wire_XIAO_RX", "electrical")
        self.assertEqual({node["key"] for node in wire["neighbors"]},
                         {"XiaoBoard_D2", "FlightControllerAIO_UART1_T1"})
        clearance = store.neighborhood("XiaoBoard", "clearance")
        self.assertAlmostEqual(clearance["edges"][0]["distance_mm"], 2.41481948)
        first = store.neighborhood("SPEAR_Drone", "assembly")
        second = store.neighborhood("SPEAR_Drone", "assembly", page=1)
        self.assertGreater(first["total"], first["page_size"])
        self.assertFalse({node["key"] for node in first["neighbors"]} &
                         {node["key"] for node in second["neighbors"]})
        self.assertIsNone(store.neighborhood("Unknown"))

    def test_mesh_clearance_moves_and_collision_changes(self):
        answer = self.ask("XIAO를 위로 1 mm 옮기면 상부 커버와 간섭해?")
        row = answer["measurements"][0]
        self.assertEqual(row["id"], "UpperCoverSmoothTail270")
        self.assertFalse(row["after"]["collision"])
        self.assertAlmostEqual(row["before"]["gap_mm"], 2.41481948, delta=0.08)
        self.assertAlmostEqual(row["after"]["gap_mm"], 1.424, delta=0.08)
        collision = self.ask("XIAO를 위로 3 mm 옮기면 상부 커버와 간섭해?")
        self.assertTrue(collision["measurements"][0]["after"]["collision"])
        self.assertEqual(self.ask("XIAO와 상부 커버 사이 간격은?")["measurements"][0]["after"], row["before"])

    def test_ollama_uses_only_retrieved_citation_ids(self):
        evidence = [{"id": "D01", "text": "후방 상부에 배치했다."}]
        for citation in ("D01", "missing"):
            body = json.dumps({"response": json.dumps({"answer": "후방 상부에 배치했다.", "citations": [citation]})})
            with patch("app.urlopen", return_value=io.BytesIO(body.encode())) as endpoint:
                if citation == "D01":
                    self.assertIn("[D01]", summarize_evidence("왜 배치했어?", evidence, "local-model"))
                    request = endpoint.call_args.args[0]
                    self.assertEqual(json.loads(request.data)["format"]["properties"]["citations"]["items"]["enum"], ["D01"])
                else:
                    with self.assertRaises(ValueError):
                        summarize_evidence("왜 배치했어?", evidence, "local-model")


if __name__ == "__main__":
    unittest.main()
