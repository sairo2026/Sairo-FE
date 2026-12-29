/**
 * 제한 중에도 쓸 수 있는 업무 목록. 한 줄에 하나씩 세우면 안내가 첫 화면을 다 차지하므로 옆으로 이어 놓는다.
 * 항목은 접지 않고 모두 보인다.
 */
export function AllowedTaskList({ labels }: { labels: readonly string[] }) {
  return (
    <ul role="list" className="flex list-disc flex-wrap gap-x-6 gap-y-0.5 pl-5">
      {labels.map((task) => (
        <li key={task}>{task}</li>
      ))}
    </ul>
  );
}
