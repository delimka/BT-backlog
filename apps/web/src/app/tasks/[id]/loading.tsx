import { SkeletonBlock, SkeletonFields, SkeletonHeading, SkeletonPage } from '../../../backlog/Skeleton';

export default function Loading() {
  return (
    <SkeletonPage label="the task">
      <SkeletonBlock width="10rem" height="0.875rem" />
      <SkeletonHeading width="60%" />
      <SkeletonBlock height="2.5rem" />
      <SkeletonBlock height="8rem" />
      <SkeletonBlock height="5rem" />
      <SkeletonFields count={3} />
    </SkeletonPage>
  );
}
