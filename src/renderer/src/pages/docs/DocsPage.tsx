import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, Info, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { docGuides, getDocLocation, docHref } from './guides';
import styles from './DocsPage.module.scss';

export function DocsPage() {
  const [location, setLocation] = useState(() => getDocLocation(window.location.hash));
  const [search, setSearch] = useState('');
  const article = useRef<HTMLElement>(null);
  const topicIndex = docGuides.findIndex((guide) => guide.id === location.topic);
  const guide = docGuides[topicIndex];
  useEffect(() => {
    const update = () => setLocation(getDocLocation(window.location.hash));
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  useEffect(() => {
    const target = location.section ? document.getElementById(`docs-${guide.id}-${location.section}`) : null;
    if (target) target.scrollIntoView({ block: 'start' });
    else if (article.current) article.current.scrollTop = 0;
  }, [guide.id, location.section]);

  return (
    <main className={styles.shell}>
      <nav className={styles.topics} aria-label="Documentation topics">
        <label className={styles.search}>
          <Search size={16} />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Find a topic…"
            aria-label="Find documentation topic"
          />
        </label>
        {['Getting started', 'Tools', 'Reference'].map((group) => {
          const items = docGuides.filter(
            (item) =>
              item.group === group && `${item.title} ${item.description}`.toLowerCase().includes(search.toLowerCase())
          );
          if (!items.length) return null;
          return (
            <div className={styles.topicGroup} key={group}>
              <h2>{group}</h2>
              {items.map((item) => (
                <a key={item.id} href={docHref(item.id)} aria-current={guide.id === item.id ? 'page' : undefined}>
                  <span>{item.title}</span>
                  {guide.id === item.id ? <ArrowRight size={14} /> : null}
                </a>
              ))}
            </div>
          );
        })}
        {!docGuides.some((item) => `${item.title} ${item.description}`.toLowerCase().includes(search.toLowerCase())) ? (
          <p className={styles.noResults}>No matching topics.</p>
        ) : null}
      </nav>
      <article className={styles.article} ref={article} aria-labelledby="docs-topic-title">
        <div className={styles.articleInner}>
          <div className={styles.breadcrumb}>
            <BookOpen size={15} />
            <a href="#docs">Documentation</a>
            <span>/</span>
            <span>{guide.title}</span>
          </div>
          <header className={styles.header}>
            <h1 id="docs-topic-title">{guide.title}</h1>
            <p>{guide.description}</p>
            {guide.view ? (
              <a className={styles.openTool} href={`#${guide.view}`}>
                Open {guide.toolLabel ?? guide.title.toLowerCase()}
                <ArrowUpRight size={16} />
              </a>
            ) : null}
          </header>
          {guide.sections.map((section, index) => (
            <section key={section.id} id={`docs-${guide.id}-${section.id}`} className={styles.section}>
              <h2>
                <span className={styles.stepNumber}>{index + 1}</span>
                <a href={docHref(guide.id, section.id)}>{section.title}</a>
              </h2>
              {section.paragraphs.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
              {section.links ? (
                <div className={styles.related}>
                  {section.links.map((link) => (
                    <a key={link.href} href={link.href}>
                      {link.title}
                      <ArrowRight size={14} />
                    </a>
                  ))}
                </div>
              ) : null}
              {section.code ? (
                <pre>
                  <code>{section.code}</code>
                </pre>
              ) : null}
            </section>
          ))}
          {guide.note ? (
            <aside className={styles.note}>
              <Info size={18} />
              <p>{guide.note}</p>
            </aside>
          ) : null}
          <nav className={styles.pagination} aria-label="Previous and next documentation topics">
            {topicIndex > 0 ? (
              <a href={docHref(docGuides[topicIndex - 1].id)}>
                <ArrowLeft size={16} />
                <span>{docGuides[topicIndex - 1].title}</span>
              </a>
            ) : (
              <span />
            )}
            {topicIndex < docGuides.length - 1 ? (
              <a href={docHref(docGuides[topicIndex + 1].id)}>
                <span>{docGuides[topicIndex + 1].title}</span>
                <ArrowRight size={16} />
              </a>
            ) : null}
          </nav>
        </div>
      </article>
      <nav className={styles.outline} aria-label="On this page">
        <h2>On this page</h2>
        {guide.sections.map((section) => (
          <a
            key={section.id}
            href={docHref(guide.id, section.id)}
            aria-current={location.section === section.id ? 'location' : undefined}
          >
            {section.title}
          </a>
        ))}
        <div className={styles.outlineRelated}>
          <h2>Related</h2>
          <a href="#docs/troubleshooting">Troubleshooting</a>
          <a href="#docs/files">Files & privacy</a>
        </div>
      </nav>
    </main>
  );
}
