import io
import json
import unittest
from unittest.mock import patch

from app import Assembly, summarize_evidence


class DemoTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.assembly = Assembly()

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
