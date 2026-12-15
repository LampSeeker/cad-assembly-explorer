import re
from collections import deque

from rdflib import Namespace, RDF, RDFS


S = Namespace("urn:spear:cad:ontology:")
SCENARIO_TERMS = {
    "Aio5vLost": r"(?<![a-z0-9])aio(?![a-z0-9]).*5\s*v|5\s*v.*(?<![a-z0-9])aio(?![a-z0-9])",
    "UartRxOpen": r"uart1[_ ]?t1|wire_xiao_rx|uart.*수신|xiao.*수신.*uart",
    "UartTxOpen": r"uart1[_ ]?r1|wire_xiao_tx|uart.*송신|xiao.*송신.*uart",
    "CameraCableOpen": r"(?<![a-z0-9])csi(?![a-z0-9])|카메라.*(?:케이블|fpc)",
}


def key(node):
    return str(node).rsplit(":", 1)[-1]


class FaultAnalysis:
    def __init__(self, graph):
        self.graph = graph
        self.scenarios = {key(node): node for node in graph.subjects(RDF.type, S.FaultScenario)}

    def label(self, node):
        label = str(self.graph.value(node, RDFS.label, default=key(node)))
        port_owner = self.graph.value(node, S.portOf)
        return f"{key(port_owner)} {label}" if port_owner is not None else label

    def options(self):
        return [{"id": scenario, "label": self.label(node)} for scenario, node in self.scenarios.items()]

    def match(self, question):
        matches = [scenario for scenario, pattern in SCENARIO_TERMS.items() if re.search(pattern, question)]
        return matches[0] if len(matches) == 1 else None

    def run(self, scenario):
        node = self.scenarios[scenario]
        source = self.graph.value(node, S.faultSource)
        source_part = self.graph.value(source, S.portOf, default=source)
        queue = deque([(source, [source])])
        seen = {source}
        impacts = []
        while queue:
            current, path = queue.popleft()
            for dependent in sorted(set(self.graph.subjects(S.requires, current)) - seen, key=str):
                seen.add(dependent)
                chain = path + [dependent]
                queue.append((dependent, chain))
                impacts.append({
                    "id": key(dependent),
                    "label": self.label(dependent),
                    "path": [self.label(step) for step in chain],
                    "level": "직접 영향" if len(chain) == 2 else "연쇄 영향",
                    "parts": sorted(key(part) for part in self.graph.objects(dependent, S.implementedBy)),
                    "evidence": sorted(str(record) for record in self.graph.objects(dependent, S.basedOn)),
                })
        return {
            "scenario": scenario,
            "label": self.label(node),
            "assumption": str(self.graph.value(node, S.assumption)),
            "source_id": key(source),
            "source_part": key(source_part),
            "impacts": impacts,
        }
