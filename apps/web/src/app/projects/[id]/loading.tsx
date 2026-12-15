import { SkeletonBlock, SkeletonHeading, SkeletonPage, SkeletonRows } from '../../../backlog/Skeleton';

export default function Loading() {
  return (
    <SkeletonPage label="the project">
      <SkeletonBlock width="6rem" height="0.875rem" />
      <SkeletonHeading />
      <SkeletonBlock height="3.5rem" />
      <SkeletonRows count={6} />
    </SkeletonPage>
  );
}
