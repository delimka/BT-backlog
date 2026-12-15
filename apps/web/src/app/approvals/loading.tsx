import { SkeletonBlock, SkeletonHeading, SkeletonPage } from '../../backlog/Skeleton';

export default function Loading() {
  return (
    <SkeletonPage label="approvals">
      <SkeletonHeading width="30%" />
      <SkeletonBlock height="12rem" />
      <SkeletonBlock height="12rem" />
    </SkeletonPage>
  );
}
