import { Suspense } from "react";
import Workbench from "@/components/workbench/Workbench";

export default async function ProjectPage(props: PageProps<"/projects/[id]">) {
  const { id } = await props.params;
  return (
    <Suspense>
      <Workbench projectId={id} />
    </Suspense>
  );
}
