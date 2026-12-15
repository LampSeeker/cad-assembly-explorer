# SPEAR CAD 지식 탐색기

FreeCAD 조립체에 자연어로 질문하는 로컬 포트폴리오 데모다. 실제 도면에서 가져온 메시와 RDF 스냅샷이 포함돼 있어서 실행 시 FreeCAD 연결이 필요 없다.

| 데모 질문 | 동작 |
| --- | --- |
| `XIAO는 어디에 고정돼 있어?` | RDF 그래프에서 클립과 나사, 내부 격벽의 체결 관계를 찾는다. |
| `왜 XIAO를 후방 상부에 배치했어?` | 부품에 연결된 설계 기록을 BM25로 검색해 근거와 함께 보여 준다. Ollama를 연결하면 검색한 기록으로 답변을 생성한다. |
| `XIAO를 위로 1 mm 옮기면 상부 커버와 간섭해?` | FCL로 이동 전후의 표면 간격과 교차 여부를 계산한다. 관련 배선과 설계 기록도 함께 볼 수 있다. |

## 실행

개발 환경은 Windows, Python 3.13, Node.js 22다. 아래 명령은 이 폴더에서 실행한다.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm ci
.\.venv\Scripts\python.exe app.py
```

브라우저에서 [로컬 앱](http://127.0.0.1:8765)을 열면 된다. 기본 모드는 검색한 설계 기록을 직접 발췌한다. 부품 이름이 질문에 있으면 그 이름이 선택 메뉴보다 우선한다.

**관계 그래프** 탭에서 부품, 포트, 배선 경로, 상위 조립체를 클릭해 연결을 따라갈 수 있다. 관계 유형으로 기구·전기·저장된 간격 측정·조립 계층을 필터링한다. 오른쪽 목록에는 관계의 방향, 근거, 경유 부품이 표시된다. 선택한 부품이나 포트의 소속 부품은 3D 뷰어와 질의 기준 부품에 연결된다.

로컬 Ollama가 실행 중이고 설치된 모델이 있다면 아래처럼 켜면 된다. `MODEL_NAME`에는 설치된 모델 이름을 넣는다. 앱이 검색한 문단과 질문을 로컬 Ollama로 보내고 반환된 인용 ID가 검색 결과에 포함되는지 검사한다.

```powershell
.\.venv\Scripts\python.exe app.py --ollama-model MODEL_NAME
```

## 인스턴싱과 인접 계산

- `data/ontology.ttl`에 부품 69개, 체결과 배선 관계, 포트, FreeCAD 원본 형상 측정을 저장했다. `data/passages.json`의 문단은 동일한 CAD 객체 ID로 연결된다.
- 앱은 시작할 때 Turtle을 SQLite의 `nodes`와 방향성 있는 `edges` 테이블로 변환해 `data/relations.sqlite3`에 저장한다. 양방향 인접 조회에 출발·도착 인덱스를 사용한다. 그래프 GUI에는 한 번에 기준 노드와 직접 연결된 이웃을 표시한다. 간격 관계는 저장된 FreeCAD 측정값이며, 가상 이동 후 간격은 기존 FCL 질의에서 계산한다.
- `data/scene.json.gz`는 고유 메시 62개를 담는다. 각 인스턴스가 메시 ID와 조립체 기준 위치·회전을 저장한다. 애플리케이션은 메시 하나로 FCL BVH와 시각화 형상을 각각 한 번 만들고 인스턴스별 배치를 적용한다.
- 이동 질의는 기존 자세와 가상 자세에서 AABB 거리 하한으로 후보를 줄인 뒤 FCL을 호출한다. 결과 목록은 두 자세 중 하나에서 5 mm 이내인 부품과 질문에 명시된 비교 부품을 담는다. XIAO 질의의 기본 비교 부품은 상부 커버다.
- 앱의 거리 값은 테셀레이션 선형 편차 0.08 mm로 만든 메시 기준이다. 스냅샷에 저장된 FreeCAD BREP 값과 근소한 차이가 있다. 판정 범위는 원래 자세와 Z축 이동 후 자세에서의 **삼각형 표면 교차**이며, 이동 중 궤적과 완전 포함은 검사 범위 밖이다.

## FreeCAD에서 메시 갱신

포함된 내보내기 스크립트는 SPEAR RDF 스냅샷에 등록된 객체를 대상으로 한다. FreeCAD에서 해당 도면을 연 뒤 Python 콘솔에서 아래처럼 실행한다. 예시 경로를 현재 프로젝트 폴더로 바꾼다.

```python
from pathlib import Path
from runpy import run_path

project = Path(r"C:/path/to/spear-spatial-rag")
run_path(str(project / "export_freecad.py"))["export"](project)
```

도면의 부품 배치가 바뀐 경우 RDF의 위치·회전과 스냅샷의 측정 기록도 같은 리비전으로 갱신해야 한다. 앱 시작 시 메시와 RDF의 객체 ID 및 배치를 검사한다.

## 검증

```powershell
.\.venv\Scripts\python.exe -m unittest -v
```

테스트는 실제 내장 조립체를 대상으로 체결·UART 관계, 검색 인용, FCL 간격과 교차 상태를 검사한다. Ollama용 테스트는 API 응답을 대역으로 사용해 인용 검증 규칙을 확인한다.
