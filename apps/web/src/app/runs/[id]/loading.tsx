import { SkeletonBlock, SkeletonHeading, SkeletonPage, SkeletonRows } from '../../../backlog/Skeleton';

export default function Loading() {
  return <SkeletonPage label="the run"><SkeletonHeading /><SkeletonBlock height="5rem" /><SkeletonRows count={4} /></SkeletonPage>;
}
