# 항성계·지형 생성기

기획 문서(우주정착 시뮬레이션 2.0) 5장·5.14·7.6의 규칙으로 항성계와 천체 타일 지도를 만드는 웹 도구.
`index.html`을 브라우저로 열면 바로 동작한다(설치·빌드 없음).

- `engine.js`: 생성과 효율 계산. 화면과 분리되어 있어 게임 본편에서도 쓸 수 있다. 임시로 정한 수치는 파일 위쪽 표(`TYPES`, `FEATURES`, `COVER` 등)에 있다.
- `app.js`, `style.css`, `index.html`: 화면.
- `engine.test.js`: 규칙 검사. 실행: `node --test tools/world-generator/engine.test.js`

주소 뒤의 `#s-242-G-yes-0-any-normal`은 seed와 옵션이다. 같은 주소는 같은 항성계를 연다.
생성 규칙이나 수치를 바꾸면 같은 seed라도 결과가 달라진다.
