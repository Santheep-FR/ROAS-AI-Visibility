
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { Button, buttonVariants } from "@workspace/ui/components/button";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@workspace/ui/components/dialog";
import { Input } from "@workspace/ui/components/input";
import { OrganizationRowIcon } from "@/components/organization-row-icon";
import { useOrganization } from "@/hooks/use-organizations";
import { useOrganizationsChanged } from "@/hooks/use-organizations";
import { organizationTree } from "@/lib/organizations/tree";
import { pageHead } from "@/lib/route-head";
import { deleteBrandFn } from "@/server/brands";

export const Route = createFileRoute("/_authed/app/org/$org/settings/brands")({
    staticData: { crumb: "Brands" },
    head: pageHead({ description: "The brands this organization tracks." }),
    component: OrganizationBrandsPage,
});

function OrganizationBrandsPage() {
    const organization = useOrganization();
    const organizationsChanged = useOrganizationsChanged();
    const { children } = organizationTree(organization);

    const [selectedBrand, setSelectedBrand] = useState<{
        id: string;
        name: string;
    } | null>(null);
    const [confirmationName, setConfirmationName] = useState("");
    const [deleting, setDeleting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const closeDialog = () => {
        if (deleting) return;
        setSelectedBrand(null);
        setConfirmationName("");
        setError(null);
    };

    const handleDelete = async () => {
        if (!selectedBrand || confirmationName !== selectedBrand.name || deleting) {
            return;
        }

        setDeleting(true);
        setError(null);

        try {
            await deleteBrandFn({
                data: {
                    brandId: selectedBrand.id,
                    confirmationName,
                },
            });

            setSelectedBrand(null);
            setConfirmationName("");
            await organizationsChanged();
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to delete brand.");
        } finally {
            setDeleting(false);
        }
    };

    return (
        <div className="max-w-2xl space-y-6">
            <h1 className="text-3xl font-bold">Brands</h1>

            <div className="flex flex-col gap-2">
                {organization.brands.length === 0 && (
                    <p className="text-sm text-muted-foreground">No brands yet.</p>
                )}

                {children.map((row) => (
                    <div key={row.key} className="flex items-center gap-2">
                        <Link
                            {...row.link}
                            className={buttonVariants({
                                variant: row.kind === "brand" ? "secondary" : "outline",
                                className: "flex-1 justify-start",
                            })}
                        >
                            <OrganizationRowIcon row={row} size="md" />
                            {row.label}
                        </Link>

                        {row.kind === "brand" && (
                            <Button
                                type="button"
                                variant="destructive"
                                size="sm"
                                onClick={() => {
                                    setSelectedBrand({ id: row.id, name: row.label });
                                    setConfirmationName("");
                                    setError(null);
                                }}
                            >
                                Delete
                            </Button>
                        )}
                    </div>
                ))}

                {organization.brandCreation.kind === "denied" && (
                    <p className="text-sm text-muted-foreground">
                        {organization.brandCreation.message}
                    </p>
                )}
            </div>

            <Dialog
                open={selectedBrand !== null}
                onOpenChange={(open) => {
                    if (!open) closeDialog();
                }}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Delete brand permanently?</DialogTitle>
                        <DialogDescription>
                            This will permanently delete{" "}
                            <strong>{selectedBrand?.name}</strong> and its associated
                            tracking data. This action cannot be undone.
                            Type the exact brand name below to confirm.
                        </DialogDescription>
                    </DialogHeader>

                    <Input
                        value={confirmationName}
                        onChange={(event) => setConfirmationName(event.target.value)}
                        placeholder={selectedBrand?.name ?? "Brand name"}
                        disabled={deleting}
                        autoComplete="off"
                    />

                    {error && (
                        <p className="text-sm text-destructive">{error}</p>
                    )}

                    <DialogFooter>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={closeDialog}
                            disabled={deleting}
                        >
                            Cancel
                        </Button>
                        <Button
                            type="button"
                            variant="destructive"
                            onClick={handleDelete}
                            disabled={
                                deleting ||
                                !selectedBrand ||
                                confirmationName !== selectedBrand.name
                            }
                        >
                            {deleting ? "Deleting..." : "Delete permanently"}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
