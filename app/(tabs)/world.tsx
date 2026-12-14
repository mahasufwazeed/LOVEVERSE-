import React, { useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, Modal, Pressable, Text, ScrollView } from 'react-native';
import { Colors } from '../../constants/theme';
import { RoomCreator3D } from '../../components/world/RoomCreator3D';
import { UnrealRenderLauncher } from '../../components/world/UnrealRenderLauncher';
import { AvatarCustomizer } from '../../components/avatars/AvatarCustomizer';
import { LoveWorldView } from '../../components/world/LoveWorldView';
import { useAuthStore } from '../../stores/authStore';
import { useCoupleStore } from '../../stores/coupleStore';
import { useWorldStore } from '../../stores/worldStore';
import { useRoomStore } from '../../stores/roomStore';
import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import type { FacialExpression } from '../../types';

// "Our World": the couple's shared 3D apartment, full screen. The classic room
// designer, the avatar studio and the Unreal launcher stay reachable from the
// world's settings sheet so no existing feature is lost.

export default function WorldScreen() {
  const { profile, updateAvatarConfig } = useAuthStore();
  const { couple, partner } = useCoupleStore();
  const { setMyExpression, subscribeToWorld, unsubscribeFromWorld } = useWorldStore();
  const { loadRoom, subscribeToRoom, unsubscribeFromRoom } = useRoomStore();
  const [studio, setStudio] = useState(false);
  const [designer, setDesigner] = useState(false);
  const [token, setToken] = useState<string | undefined>(undefined);

  const coupleId = couple?.id || `demo-solo-${profile?.id || 'local'}`;
  const demo = !isSupabaseConfigured || coupleId.startsWith('demo-');

  useEffect(() => {
    if (couple?.id && profile?.id) {
      subscribeToWorld(couple.id, profile.id);
      loadRoom(couple.id);
      subscribeToRoom(couple.id, profile.id);
    }
    return () => {
      unsubscribeFromWorld();
      unsubscribeFromRoom();
    };
  }, [couple?.id, profile?.id]);

  // real accounts authenticate to the world server with their Supabase access token
  useEffect(() => {
    if (demo || !isSupabaseConfigured) return;
    supabase.auth.getSession().then(({ data }) => setToken(data.session?.access_token || undefined));
  }, [demo]);

  const me = useMemo(
    () =>
      profile
        ? { userId: profile.id, displayName: profile.displayName || 'Me', role: (profile.profileLabel === 'her' ? 'her' : profile.profileLabel === 'him' ? 'him' : 'partner') as 'him' | 'her' | 'partner', avatar: profile.avatarConfig }
        : null,
    // avatar changes are pushed separately so the world is not rebuilt
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [profile?.id, profile?.displayName, profile?.profileLabel]
  );
  const partnerP = useMemo(
    () =>
      partner
        ? { userId: partner.id, displayName: (partner.displayName || 'Partner').replace(/[^\p{L}\p{N}\s'-]/gu, '').trim() || 'Partner', role: (partner.profileLabel === 'her' ? 'her' : partner.profileLabel === 'him' ? 'him' : 'partner') as 'him' | 'her' | 'partner', avatar: partner.avatarConfig }
        : null,
    [partner?.id]
  );

  if (!me || !profile) return <View style={styles.container} />;
  if (!demo && !token) return <View style={styles.container} />;

  return (
    <View style={styles.container}>
      <LoveWorldView
        me={me}
        partner={partnerP}
        coupleId={coupleId}
        token={token}
        demo={demo}
        avatarConfig={profile.avatarConfig}
        onExpression={(e) => setMyExpression(e as FacialExpression)}
        onOpenAvatarStudio={() => setStudio(true)}
        onOpenDecorator={() => setDesigner(true)}
        extraSettings={
          <View style={{ marginTop: 12 }}>
            <UnrealRenderLauncher coupleId={couple?.id} userId={profile?.id} />
          </View>
        }
      />

      <AvatarCustomizer visible={studio} initialConfig={profile.avatarConfig} onSave={updateAvatarConfig} onClose={() => setStudio(false)} />

      <Modal visible={designer} animationType="slide" onRequestClose={() => setDesigner(false)}>
        <View style={styles.designer}>
          <View style={styles.designerBar}>
            <Text style={styles.designerTitle}>Room designer (classic)</Text>
            <Pressable accessibilityRole="button" onPress={() => setDesigner(false)} style={styles.close}>
              <Text style={styles.closeText}>Back to our world</Text>
            </Pressable>
          </View>
          <ScrollView>
            <RoomCreator3D />
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#17121c' },
  designer: { flex: 1, backgroundColor: Colors.background },
  designerBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 14 },
  designerTitle: { fontSize: 18, fontWeight: '800', color: Colors.textDark },
  close: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: 16, backgroundColor: Colors.primarySoft },
  closeText: { color: Colors.primary, fontWeight: '800' },
});
