import type { JSX } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { ThumbnailProject } from '../../../../../shared/types';
import styles from './ProjectRail.module.scss';

interface ProjectRailProps {
  projects: ThumbnailProject[];
  activeId?: string;
  onCreate: () => void;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
}

export function ProjectRail({ projects, activeId, onCreate, onSelect, onDelete }: ProjectRailProps): JSX.Element {
  return (
    <aside className={styles.rail}>
      <button className={styles.newProject} type="button" onClick={onCreate}>
        <Plus size={20} /> New project
      </button>
      <div className={styles.caption}>Projects</div>
      <div className={styles.projectList}>
        {projects.map((project, index) => (
          <button
            key={project.id}
            className={`${styles.project} ${activeId === project.id ? styles.active : ''}`}
            type="button"
            title={`${project.name} · ${project.width} × ${project.height}`}
            onClick={() => onSelect(project.id)}
          >
            <span className={styles.preview} data-swatch={index % 4}>
              <strong>
                {project.selectedTitle ||
                  project.layers.find((layer) => layer.kind === 'text')?.text ||
                  'New thumbnail'}
              </strong>
            </span>
            <span className={styles.projectName}>{project.name}</span>
            <span className={styles.meta}>
              {project.width} × {project.height}
            </span>
            <span
              className={styles.delete}
              role="button"
              tabIndex={0}
              title="Delete project"
              onClick={(event) => {
                event.stopPropagation();
                onDelete(project.id);
              }}
              onKeyDown={(event) => event.key === 'Enter' && onDelete(project.id)}
            >
              <Trash2 size={14} />
            </span>
          </button>
        ))}
      </div>
    </aside>
  );
}
