// Adapted from shadcn/ui's React Aria sidebar (MIT).
// https://github.com/shadcn-ui/ui/blob/main/apps/v4/registry/bases/aria/ui/sidebar.tsx
// Uses Voicy's CSS tokens instead of introducing a second styling system.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { Button, Link, ModalOverlay, Modal, Dialog, Heading, type LinkProps } from 'react-aria-components';
import { PanelLeft, X } from 'lucide-react';

interface SidebarContextValue {
  open: boolean;
  isMobile: boolean;
  openMobile: boolean;
  setOpenMobile: (open: boolean) => void;
  toggleSidebar: () => void;
}
const SidebarContext = createContext<SidebarContextValue | null>(null);

export function useSidebar(): SidebarContextValue {
  const context = useContext(SidebarContext);
  if (!context) throw new Error('Sidebar requires SidebarProvider');
  return context;
}

export function SidebarProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(() => localStorage.getItem('voicy-sidebar') !== 'collapsed');
  const [isMobile, setIsMobile] = useState(() => window.matchMedia('(max-width: 760px)').matches);
  const [openMobile, setOpenMobile] = useState(false);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 760px)');
    const update = () => {
      setIsMobile(media.matches);
      setOpenMobile(false);
    };
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const toggleSidebar = useCallback(() => {
    if (isMobile) setOpenMobile((value) => !value);
    else
      setOpen((value) => {
        localStorage.setItem('voicy-sidebar', value ? 'collapsed' : 'expanded');
        return !value;
      });
  }, [isMobile]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() === 'b' &&
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        !(
          event.target instanceof HTMLElement &&
          event.target.closest('input, textarea, select, [contenteditable="true"]')
        )
      ) {
        event.preventDefault();
        toggleSidebar();
      }
    };
    const close = () => setOpenMobile(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('hashchange', close);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('hashchange', close);
    };
  }, [toggleSidebar]);
  return (
    <SidebarContext.Provider value={{ open, isMobile, openMobile, setOpenMobile, toggleSidebar }}>
      <div className="app-layout" data-slot="sidebar-wrapper" data-state={open ? 'expanded' : 'collapsed'}>
        {children}
      </div>
    </SidebarContext.Provider>
  );
}

export function Sidebar({ children }: { children: ReactNode }) {
  const { open, isMobile, openMobile, setOpenMobile } = useSidebar();
  if (isMobile)
    return (
      <ModalOverlay className="sidebar-overlay" isOpen={openMobile} onOpenChange={setOpenMobile} isDismissable>
        <Modal className="sidebar-modal">
          <Dialog className="app-sidebar" aria-label="Voicy navigation">
            <Heading slot="title" className="sr-only">
              Voicy navigation
            </Heading>
            <Button className="sidebar-close" aria-label="Close navigation" onPress={() => setOpenMobile(false)}>
              <X size={18} />
            </Button>
            {children}
          </Dialog>
        </Modal>
      </ModalOverlay>
    );
  return (
    <aside
      id="app-sidebar"
      className="app-sidebar"
      data-slot="sidebar"
      data-side="left"
      data-collapsible={open ? '' : 'icon'}
      aria-label="Voicy navigation"
    >
      {children}
    </aside>
  );
}

export function SidebarTrigger() {
  const { open, isMobile, openMobile, toggleSidebar } = useSidebar();
  return (
    <Button
      className="sidebar-trigger"
      data-slot="sidebar-trigger"
      aria-label="Toggle navigation (Ctrl+B)"
      aria-expanded={isMobile ? openMobile : open}
      onPress={toggleSidebar}
    >
      <PanelLeft size={18} />
    </Button>
  );
}
export function SidebarHeader(props: ComponentProps<'div'>) {
  return <div data-slot="sidebar-header" {...props} />;
}
export function SidebarContent(props: ComponentProps<'div'>) {
  return <div data-slot="sidebar-content" {...props} />;
}
export function SidebarFooter(props: ComponentProps<'div'>) {
  return <div data-slot="sidebar-footer" {...props} />;
}
export function SidebarGroup(props: ComponentProps<'div'>) {
  return <div data-slot="sidebar-group" {...props} />;
}
export function SidebarGroupLabel(props: ComponentProps<'div'>) {
  return <div data-slot="sidebar-group-label" {...props} />;
}
export function SidebarMenu(props: ComponentProps<'ul'>) {
  return <ul data-slot="sidebar-menu" {...props} />;
}
export function SidebarMenuItem(props: ComponentProps<'li'>) {
  return <li data-slot="sidebar-menu-item" {...props} />;
}
export function SidebarMenuButton({ isActive, onPress, ...props }: LinkProps & { isActive?: boolean }) {
  const { setOpenMobile } = useSidebar();
  return (
    <Link
      data-slot="sidebar-menu-button"
      data-active={isActive || undefined}
      aria-current={isActive ? 'page' : undefined}
      {...props}
      onPress={(event) => {
        onPress?.(event);
        setOpenMobile(false);
      }}
    />
  );
}
