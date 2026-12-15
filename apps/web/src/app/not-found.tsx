import Link from 'next/link';

export default function NotFound() {
  return (
    <>
      <h1>Not found</h1>
      <p>This project, task or page does not exist. It may have a different id.</p>
      <p>
        <Link href="/">Go to the projects</Link>
      </p>
    </>
  );
}
