import {
	IconChartBar,
	IconDashboard,
	IconLink,
	IconMessages,
	IconMoodSmile,
	IconSitemap,
	IconSpeakerphone,
	IconTarget,
} from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import {
	Sidebar,
	SidebarContent,
	SidebarFooter,
	SidebarHeader,
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuItem,
	useSidebar,
} from "@workspace/ui/components/sidebar";
import { Logo } from "@/components/logo";
import { NavAppInfo } from "@/components/nav-app-info";
import { type NavGroup, NavMain } from "@/components/nav-main";
import { keepPortalFilters } from "@/lib/share/portal-search";

function dashboardGroup(brandId: string): NavGroup {
	const search = (prev: Record<string, unknown>) => keepPortalFilters(prev, brandId);
	return {
		label: "Dashboard",
		items: [
			{ title: "Overview", link: { to: "/client", search }, icon: IconDashboard, exact: true },
			{ title: "Visibility", link: { to: "/client/visibility", search }, icon: IconChartBar },
			{ title: "Share of Voice", link: { to: "/client/share-of-voice", search }, icon: IconSpeakerphone },
			{ title: "Sentiment", link: { to: "/client/sentiment", search }, icon: IconMoodSmile },
			{ title: "Responses", link: { to: "/client/responses", search }, icon: IconMessages },
			{ title: "Query Fan-Out", link: { to: "/client/query-fan-out", search }, icon: IconSitemap },
			{ title: "Citations", link: { to: "/client/citations", search }, icon: IconLink },
			{ title: "Opportunities", link: { to: "/client/opportunities", search }, icon: IconTarget },
		],
	};
}

export function ClientSidebar({ brandId }: { brandId: string }) {
	const { setOpenMobile } = useSidebar();

	return (
		<Sidebar variant="inset">
			<SidebarHeader>
				<SidebarMenu>
					<SidebarMenuItem>
						<SidebarMenuButton
							size="lg"
							render={
								<Link
									to="/client"
									search={(prev: Record<string, unknown>) => keepPortalFilters(prev, brandId)}
									onClick={() => setOpenMobile(false)}
								/>
							}
						>
							<Logo iconClassName="!size-5" />
						</SidebarMenuButton>
					</SidebarMenuItem>
				</SidebarMenu>
			</SidebarHeader>
			<SidebarContent>
				<NavMain groups={[dashboardGroup(brandId)]} />
			</SidebarContent>
			<SidebarFooter>
				<NavAppInfo />
			</SidebarFooter>
		</Sidebar>
	);
}
