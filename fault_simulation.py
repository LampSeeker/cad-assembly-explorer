from fmdtools.define.block.function import Function
from fmdtools.define.container.mode import Fault, Mode
from fmdtools.define.container.parameter import Parameter
from fmdtools.define.container.state import State
from fmdtools.sim import propagate
from rdflib import RDF

from fault_analysis import S, key


class DependencyParameters(Parameter):
    required_masks: tuple = ()


class DependencyState(State):
    failed_mask: int = 0


class DependencyMode(Mode):
    fault_source_lost = Fault()


class DependencyModel(Function):
    container_p = DependencyParameters
    container_s = DependencyState
    container_m = DependencyMode

    def dynamic_behavior(self):
        previous = self.s.failed_mask
        current = previous | int(self.m.has_fault("source_lost"))
        for index, required in enumerate(self.p.required_masks, start=1):
            if previous & required:
                current |= 1 << index
        self.s.failed_mask = current


def simulate_fault(analysis, scenario, fault_step):
    graph = analysis.graph
    source = graph.value(analysis.scenarios[scenario], S.faultSource)
    functions = sorted(graph.subjects(RDF.type, S.Function), key=str)
    bits = {node: 1 << index for index, node in enumerate([source, *functions])}
    masks = tuple(sum(bits.get(node, 0) for node in set(graph.objects(function, S.requires)))
                  for function in functions)
    model = DependencyModel(
        name="dependencies",
        p={"required_masks": masks},
        sp={"end_time": fault_step + len(functions) + 1},
        track={"s": ("failed_mask",)},
    )
    _, histories = propagate.one_fault(model, "source_lost", time=fault_step, showprogress=False)
    history = histories.get_faulty().flatten()
    frames = [{
        "step": int(step),
        "source_failed": bool(mask & bits[source]),
        "failed": [key(function) for function in functions if mask & bits[function]],
    } for step, mask in zip(history["time"], history["s.failed_mask"], strict=True)]
    return {
        "engine": "fmdtools",
        "fault_step": fault_step,
        "functions": [{"id": key(node), "label": analysis.label(node)} for node in functions],
        "frames": frames,
    }
