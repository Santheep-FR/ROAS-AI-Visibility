
import { useState } from "react";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@workspace/ui/components/dialog";
import { Button } from "@workspace/ui/components/button";
import { IconDownload } from "@tabler/icons-react";

export type ExportFormat = "pdf" | "xlsx" | "csv";

export type ExportDialogProps = {
	title: string;
	description?: string;
	disabled?: boolean;
	onExport: (options: {
		format: ExportFormat;
		includeRawData: boolean;
	}) => void | Promise<void>;
};

export function ExportDialog({
	title,
	description = "Choose your download format and report version.",
	disabled = false,
	onExport,
}: ExportDialogProps) {
	const [format, setFormat] = useState<ExportFormat>("pdf");
	const [includeRawData, setIncludeRawData] = useState(false);

	return (
		<Dialog>
			<DialogTrigger
				render={
					<Button variant="outline" size="sm" disabled={disabled}>
						<IconDownload className="mr-2 size-4" />
						Export
					</Button>
				}
			/>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle>{title}</DialogTitle>
					<DialogDescription>{description}</DialogDescription>
				</DialogHeader>

				<div className="space-y-5">
					<div className="space-y-2">
						<p className="text-sm font-medium">Download format</p>
						<div className="grid grid-cols-3 gap-2">
							{(["pdf", "xlsx", "csv"] as const).map((item) => (
								<Button
									key={item}
									type="button"
									variant={format === item ? "default" : "outline"}
									onClick={() => setFormat(item)}
								>
									{item === "xlsx" ? "Excel" : item.toUpperCase()}
								</Button>
							))}
						</div>
					</div>

					<div className="space-y-3">
						<p className="text-sm font-medium">Report version</p>

						<label className="flex cursor-pointer items-start gap-3 rounded-md border p-3">
							<input
								type="radio"
								name="report-version"
								checked={!includeRawData}
								onChange={() => setIncludeRawData(false)}
								className="mt-1"
							/>
							<span>
								<span className="block text-sm font-medium">
									Without Raw Data
								</span>
								<span className="text-xs text-muted-foreground">
									Complete report with metrics, analysis, charts and insights.
								</span>
							</span>
						</label>

						<label className="flex cursor-pointer items-start gap-3 rounded-md border p-3">
							<input
								type="radio"
								name="report-version"
								checked={includeRawData}
								onChange={() => setIncludeRawData(true)}
								className="mt-1"
							/>
							<span>
								<span className="block text-sm font-medium">
									With Raw Data
								</span>
								<span className="text-xs text-muted-foreground">
									Complete report with an additional raw-data appendix.
								</span>
							</span>
						</label>
					</div>

					<Button
						className="w-full"
						onClick={() => onExport({ format, includeRawData })}
					>
						<IconDownload className="mr-2 size-4" />
						Generate Download
					</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
}
