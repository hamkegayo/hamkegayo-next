---
name: pr-review-loop
description: PR 을 올리기 전 로컬 리뷰 워커 루프(리뷰 → 작성 워커 수정 → 재리뷰)를 돌리고, PR 을 올린 뒤 GitHub 리뷰 에이전트(claude[bot])의 리뷰에 대응한다. 리뷰 기준은 docs/pr-review-guidelines.md 하나다. 작성 워커·리뷰 워커·오케스트레이터 역할 분리, 등급(must-fix/should-fix/nit/needs-human)별 종료·정지 조건, 최대 5회 반복, Orca 워커 간 전달 방식, /claude-review 재리뷰와 리뷰 에이전트 장애 시 관리자 우회 절차를 다룬다. 코드·문서 작업을 마치고 PR 을 만들기 전, PR 리뷰 코멘트에 대응할 때 사용한다.
---

# Codex 연결 파일

이 저장소의 리뷰 루프 스킬 정본은
[`../../../.claude/skills/pr-review-loop/SKILL.md`](../../../.claude/skills/pr-review-loop/SKILL.md)다.

1. 이 스킬을 사용할 때 위 정본 파일 전체를 먼저 읽는다.
2. 정본의 지침을 그대로 따른다.
3. 규칙 내용을 이 파일에 복사하거나 여기서 수정하지 않는다.
