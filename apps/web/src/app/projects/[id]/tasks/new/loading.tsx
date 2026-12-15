import { SkeletonBlock, SkeletonFields, SkeletonHeading, SkeletonPage } from '../../../../../backlog/Skeleton';

export default function Loading() {
  return (
    <SkeletonPage label="the form">
      <SkeletonBlock width="10rem" height="0.875rem" />
      <SkeletonHeading width="50%" />
      <SkeletonFields count={6} />
    </SkeletonPage>
  );
}
