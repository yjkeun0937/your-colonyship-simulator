# 우주정착 시뮬레이션 2.0

개척선을 타고 새 항성계에 도착해 거점을 키우는 웹 게임입니다. 단계별로 만들고 있으며, 지금은 **8단계: 새 게임, 적재, 항해**까지 들어 있습니다. 3D 항성계에서 머무를 궤도를 고르고 탐사선으로 천체를 조사한 뒤, 셔틀로 자재를 내려 지표에 거점을 세웁니다. 조선소에서 화물선을 지으면 우주 거점과 다른 천체로 넓혀 나가며 자원을 주고받을 수 있습니다.

바로 해 보기: https://yjkeun0937.github.io/your-colonyship-simulator/ (메인 브랜치에 합쳐질 때마다 자동으로 갱신됩니다)

## 실행

```
npm install
npm run dev      # 개발용 실행
npm test         # 시험
npm run build    # dist/에 배포용 파일 만들기
```

## 구조

- `src/data/` 수치 데이터. 밸런싱은 여기만 고칩니다. `provisional`에 적힌 항목은 기획 문서에 값이 없어 임시로 넣은 가안입니다.
- `src/sim/` 게임 규칙. 화면과 무관한 순수 계산이며, 상태는 그대로 JSON으로 저장됩니다.
- `src/world/` 항성계와 지형 생성
- `src/app/`, `src/ui/` 저장, 진행, 화면
- `src/assets/` 지형 타일 그림(`terrain.webp`)과 히트맵용 선 무늬(`pattern.png`). `python3 tools/tiles/make.py`로 다시 만듭니다(numpy, Pillow 필요).
- `tests/` 시험. `autoplay.ts`는 도착부터 자동으로 진행하며 막히는 곳을 찾습니다.
- `tools/world-generator/` 지형 생성기 도구(별도 웹 페이지)

규칙과 의도의 기준은 기획 문서, 수치의 기준은 `src/data/`입니다.
