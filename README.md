# CAD Assembly Explorer

CAD 조립체의 3D 형상, 부품 관계, 설계 기록을 연결해 **설계 변경과 고장 영향 검토**를 지원하는 로컬 웹 애플리케이션입니다. 같은 부품을 기준으로 이동 후 간격을 계산하고, 체결과 배선을 추적하며, 고장 시 영향을 받는 기능을 확인할 수 있습니다.

**SPEAR는 시연용 조립체입니다.** 저장소에는 이 도면에서 추출한 부품 69개와 고유 메시 62개가 포함되어 있습니다. 제공된 데이터로 실행할 때는 FreeCAD를 설치할 필요가 없습니다.

![AIO 5V 상실이 XIAO로 전파되는 단계에서 AIO와 XIAO가 붉게 표시된 3D 뷰어](docs/fault-playback.png)

*AIO 5V 출력 상실 시나리오의 재생 화면입니다. 고장 시작 부품과 영향을 받는 부품을 단계에 따라 강조합니다.*

## 주요 기능

| 검토 작업 | 사용 방법 |
| --- | --- |
| **이동 후 간섭 확인** | 질의 창에 `XIAO를 위로 1 mm 이동하면 상부 커버와 간섭합니까?`를 입력합니다. FCL이 이동 전후의 간격과 메시 표면 교차 여부를 계산합니다. |
| **체결·배선 관계 확인** | **관계 그래프**에서 부품과 포트를 선택합니다. 연결 방향과 근거를 확인한 뒤, 선택한 부품을 3D 뷰어에서 확인할 수 있습니다. |
| **설계 근거 조회** | `XIAO를 후방 상부에 배치한 이유는 무엇입니까?`를 입력합니다. 관련 설계 기록의 원문과 출처를 확인할 수 있습니다. |
| **유사 형상 검색** | 부품을 선택하고 **형상 검색**을 실행합니다. 검색 결과에서 후보의 위치와 체결 관계를 확인할 수 있습니다. |
| **고장 영향 분석** | AIO 5V 상실, UART 수신·송신선 단선, 카메라 CSI 케이블 분리 중 하나를 선택합니다. 영향 경로를 조회하거나 고장을 주입할 단계를 지정해 3D 타임라인으로 재생할 수 있습니다. |

XIAO를 Z축 방향으로 **+1 mm** 이동시킨 예제에서 상부 커버와의 메시 간격은 **2.409 mm에서 1.424 mm**로 줄었습니다. **+3 mm** 위치에서는 메시 표면이 교차했습니다. 유사 형상 검색에서는 암 1과 나머지 암 3개가 가까운 후보로 검색됩니다.

## 빠른 시작

**검증 환경**은 Windows, Python 3.13, Node.js 22, Chrome입니다. 저장소를 복제한 뒤 루트 디렉터리에서 실행합니다.

```powershell
git clone https://github.com/LampSeeker/cad-assembly-explorer.git
cd cad-assembly-explorer
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm ci
.\.venv\Scripts\python.exe app.py
```

브라우저에서 [http://127.0.0.1:8765](http://127.0.0.1:8765)를 엽니다. 다른 포트를 사용하려면 `app.py --port 8766`처럼 지정합니다. Windows에서 Python 의존성 빌드 중 C++ 컴파일러 오류가 발생하면 [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/)의 C++ 빌드 도구가 필요할 수 있습니다.

### 선택 설정 · 로컬 Ollama

기본 실행에서는 BM25로 설계 기록을 검색하고 일치하는 원문과 출처를 표시합니다. 검색 내용을 바탕으로 답변을 생성하려면 실행 중인 로컬 Ollama의 설치 모델 이름을 지정합니다.

```powershell
.\.venv\Scripts\python.exe app.py --ollama-model MODEL_NAME
```

## 시스템 구성

| 데이터 또는 모듈 | 역할 |
| --- | --- |
| [`data/scene.json.gz`](data/scene.json.gz) | 고유 메시와 인스턴스별 위치·회전을 제공합니다. Three.js와 FCL은 같은 메시를 사용합니다. |
| [`data/ontology.ttl`](data/ontology.ttl), [`graph_store.py`](graph_store.py) | CAD 객체 ID를 기준으로 체결·배선·조립 관계를 저장합니다. 실행 시 SQLite의 노드와 방향성 있는 관계로 변환합니다. |
| [`data/passages.json`](data/passages.json) | 부품 ID와 설계 기록을 연결합니다. 검색에서 부품으로 후보를 좁힌 뒤 BM25로 문단을 정렬합니다. |
| [`shape_index.py`](shape_index.py) | 메시의 표면 특징으로 35차원 벡터를 만들고 SQLite의 sqlite-vec로 유사 형상을 검색합니다. |
| [`data/faults.ttl`](data/faults.ttl), [`fault_simulation.py`](fault_simulation.py) | 고장 시나리오와 기능 의존성을 정의하고, NASA fmdtools로 지정한 단계에 고장을 주입해 상태를 계산합니다. |

## 다른 조립체 적용 범위

형상 비교, 메시 간격 계산, RDF 관계 조회, 고장 전파 계산은 각각 메시·배치 데이터와 관계 모델을 입력으로 사용합니다. 다른 조립체에도 같은 분석 방식을 적용하려면 모델의 부품 ID에 맞춰 메시와 배치, 체결·배선 관계, 필요한 설계 기록과 고장 규칙을 준비해야 합니다.

현재 빠른 시작, FreeCAD 내보내기 스크립트의 조립체 루트, 기본 질문과 고장 시나리오는 SPEAR 예제에 맞춰져 있습니다. 새 조립체를 바로 열려면 이 설정을 프로젝트별로 분리하고 CAD·관계 데이터 가져오기 경로를 추가해야 합니다.

## FreeCAD 예제 스냅샷 갱신

FreeCAD에서 SPEAR 도면을 연 뒤 Python 콘솔에서 아래 코드를 실행합니다. 예시 경로는 저장소의 실제 경로로 변경합니다.

```python
from pathlib import Path
from runpy import run_path

project = Path(r"C:/path/to/cad-assembly-explorer")
run_path(str(project / "export_freecad.py"))["export"](project)
```

내보내기는 RDF 스냅샷에 등록된 객체를 대상으로 합니다. 도면에서 부품 배치를 변경했다면 RDF의 위치·회전과 측정 기록도 동일한 리비전으로 갱신해야 합니다. 애플리케이션은 시작 시 메시와 RDF의 객체 ID 및 배치를 비교합니다.

## 검증과 적용 범위

```powershell
.\.venv\Scripts\python.exe -m unittest -v
```

자동 테스트는 체결과 UART 관계, 검색 인용, FCL 간격과 교차, 형상 검색, 고장 전파 순서를 다룹니다. Ollama 연동에서는 모의 응답으로 인용 ID 검증을 확인합니다.

- **공간 분석**은 0.08 mm 선형 편차로 테셀레이션한 메시를 사용합니다. 이동 전 자세와 지정한 이동 후 자세를 비교하며, 이동 경로 전체의 연속 충돌 및 한 형상이 다른 형상을 완전히 포함하는 경우는 검사 범위 밖입니다.
- **형상 검색**은 표면 특징이 비슷한 후보를 찾습니다. 부품의 치수 공차와 장착 호환성은 도면에서 별도로 확인해야 합니다.
- **고장 분석**은 등록된 기능 의존성과 시나리오 가정으로 계산합니다. 타임라인의 한 단계는 의존 관계 하나를 따라 전파되는 논리적 단위이며, 실제 회로의 전압 강하 시간이나 리셋 지연은 측정이 필요합니다.
