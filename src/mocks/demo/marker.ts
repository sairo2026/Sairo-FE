/**
 * 운영 번들에 시연 데이터가 섞였는지 점검 스크립트(scripts/check-production-bundle.mjs)가 찾는 표지다.
 * 시연 빌드에서만 나타나야 하고, 표시 요소가 항상 이 값을 그려서 번들 최적화로 사라지지 않는다.
 */
export const DEMO_MARKER = "sairo-demo-seed-marker";
