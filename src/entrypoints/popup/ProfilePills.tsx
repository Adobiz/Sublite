import { getModelBrandTheme } from '../../shared/model-colors';
import type { UsageKind } from '../../shared/types';

export interface SavedProfileItem {
  id: string;
  name: string;
  preset: string;
  model: string;
}

interface ProfilePillsProps {
  kind: UsageKind;
  ariaLabel: string;
  items: SavedProfileItem[];
  activeId?: string;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
}

export function ProfilePills({
  kind,
  ariaLabel,
  items,
  activeId,
  onSelect,
  onDelete,
}: ProfilePillsProps) {
  if (items.length === 0) return null;

  return (
    <div class="profile-pills" aria-label={ariaLabel}>
      {items.map((item) => {
        const isActive = activeId === item.id;
        const brand = getModelBrandTheme(item.model, item.preset, kind);
        return (
          <span key={item.id} class={`profile-pill ${isActive ? 'active' : ''}`}>
            <button
              type="button"
              class="profile-pill-btn"
              title={`${item.preset} · ${item.model}`}
              onClick={() => onSelect(item.id)}
            >
              <i
                class={`legend-dot ${brand.known ? '' : 'unfilled'}`}
                style={
                  brand.known
                    ? { backgroundColor: brand.color }
                    : { borderColor: brand.color }
                }
              />
              <span class="profile-pill-name">{item.name}</span>
            </button>
            <button
              type="button"
              class="profile-pill-del"
              title="删除方案"
              onClick={() => onDelete(item.id)}
            >
              ×
            </button>
          </span>
        );
      })}
    </div>
  );
}
