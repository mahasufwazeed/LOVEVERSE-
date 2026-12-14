import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { timeline } from '../lib/story';
import type { SharedMemory } from '../types';

type Draft = Pick<SharedMemory, 'title' | 'memoryDate' | 'description'>;

async function readCloud(space: string) {
  const items: SharedMemory[] = [];
  while (true) {
    const { data, error } = await supabase
      .from('shared_memories')
      .select(
        'id,coupleId:couple_id,creatorId:creator_id,title,description,memoryDate:memory_date,createdAt:created_at'
      )
      .eq('couple_id', space)
      .order('id')
      .range(items.length, items.length + 199);
    if (error) throw error;
    items.push(...data);
    if (data.length < 200) return items;
  }
}

// The screen remounts for each account and space so drafts and results stay isolated.
export function useStory(user: string, space: string) {
  const local = !isSupabaseConfigured || user.startsWith('user-') || user.startsWith('demo-');
  const key = 'loveverse:story:' + user + ':' + space;
  const [items, setItems] = useState<SharedMemory[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const revision = useRef(0);
  const enabled = Boolean(user && (space || local));

  const refresh = useCallback(async () => {
    if (!enabled) return;
    const request = ++revision.current;
    try {
      const rows = local
        ? JSON.parse((await AsyncStorage.getItem(key)) ?? '[]')
        : await readCloud(space);
      if (request !== revision.current) return;
      setItems(timeline(rows));
      setStatus('ready');
    } catch {
      if (request === revision.current) setStatus('error');
    }
  }, [enabled, key, local, space]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    const channel = local
      ? null
      : supabase
          .channel('story:' + space)
          .on(
            'postgres_changes',
            {
              event: 'INSERT',
              schema: 'public',
              table: 'shared_memories',
              filter: 'couple_id=eq.' + space,
            },
            refresh
          )
          .subscribe((state) => {
            if (state === 'SUBSCRIBED') void refresh();
          });
    return () => {
      revision.current++;
      listener.remove();
      if (channel) void supabase.removeChannel(channel);
    };
  }, [enabled, local, refresh, space]);

  async function add(draft: Draft) {
    if (!enabled || status !== 'ready' || writing.current) return false;
    writing.current = true;
    setSaving(true);
    try {
      if (local) {
        const row = {
          ...draft,
          id: String(Date.now()),
          createdAt: new Date().toISOString(),
          creatorId: user,
          coupleId: space,
        };
        const updated = timeline([...items, row]);
        await AsyncStorage.setItem(key, JSON.stringify(updated));
        revision.current++;
        setItems(updated);
      } else {
        const { error } = await supabase.from('shared_memories').insert({
          couple_id: space,
          creator_id: user,
          title: draft.title,
          description: draft.description,
          memory_date: draft.memoryDate,
        });
        if (error) throw error;
        await refresh();
      }
      return true;
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }

  return { items, local, enabled, status, saving, refresh, add };
}
