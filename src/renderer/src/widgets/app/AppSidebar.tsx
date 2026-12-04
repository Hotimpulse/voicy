import { AudioLines, Menu } from 'lucide-react';
import { Button, Tooltip, TooltipTrigger } from 'react-aria-components';
import { appNavigation, type AppView } from '../../shared/model/navigation';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '../../shared/ui/sidebar';

export function AppSidebar({ activeView }: { activeView: AppView }) {
  return (
    <Sidebar>
      <SidebarHeader>
        <a className="sidebar-brand" href="#settings" aria-label="Voicy dictation">
          <AudioLines size={25} />
          <span>Voicy</span>
        </a>
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label="Voicy sections">
          {['Tools', 'Resources'].map((group) => (
            <SidebarGroup key={group}>
              <SidebarGroupLabel>{group}</SidebarGroupLabel>
              <SidebarMenu>
                {appNavigation
                  .filter((item) => item.group === group)
                  .map((item) => (
                    <SidebarMenuItem key={item.id}>
                      <TooltipTrigger delay={300}>
                        <SidebarMenuButton
                          href={`#${item.id}`}
                          isActive={activeView === item.id}
                          aria-label={item.title}
                        >
                          <item.icon size={18} />
                          <span>{item.title}</span>
                        </SidebarMenuButton>
                        <Tooltip className="sidebar-tooltip" placement="right">
                          {item.title}
                        </Tooltip>
                      </TooltipTrigger>
                    </SidebarMenuItem>
                  ))}
              </SidebarMenu>
            </SidebarGroup>
          ))}
        </nav>
      </SidebarContent>
      <SidebarFooter>
        <TooltipTrigger delay={300}>
          <Button
            className="sidebar-app-menu"
            onPress={() => void window.voicy.showAppMenu()}
            aria-label="Open application menu"
          >
            <Menu size={18} />
            <span>Application menu</span>
          </Button>
          <Tooltip className="sidebar-tooltip" placement="right">
            Application menu
          </Tooltip>
        </TooltipTrigger>
        <div className="sidebar-shortcut">
          <span>Toggle sidebar</span>
          <kbd>Ctrl B</kbd>
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}
