import { SkeletonBlock, SkeletonFields, SkeletonHeading, SkeletonPage, SkeletonRows } from '../backlog/Skeleton';

export default function Loading() {
  return (
    <SkeletonPage label="projects">
      <SkeletonHeading width="30%" />
      <SkeletonBlock height="4rem" />
      <SkeletonRows count={4} />
      <SkeletonFields count={2} />
    </SkeletonPage>
  );
}
