import { PageHeader } from '@/components/ui/PageHeader';
import { ToolsHub } from '@/components/tools/ToolsHub';

export default function ToolsPage() {
  return (
    <div className="flex-1 w-full space-y-5">
      <PageHeader title="Herramientas" description="Descarga, convierte, corta y analiza audio" />

      <ToolsHub />
    </div>
  );
}
