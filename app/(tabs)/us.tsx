import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Alert,
  Modal,
  TextInput,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { Colors, Radii, Spacing } from '../../constants/theme';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { useAuthStore } from '../../stores/authStore';
import { useCoupleStore } from '../../stores/coupleStore';
import { localDay, milestone, timeline, validDay } from '../../lib/story';
import { useStory } from '../../services/useStory';

export default function UsScreen() {
  const user = useAuthStore((state) => state.profile?.id ?? '');
  const space = useCoupleStore((state) => state.couple?.id ?? '');
  return <Story key={user + ':' + space} user={user} space={space} />;
}

function Story({ user, space }: { user: string; space: string }) {
  const { profile, signOut } = useAuthStore();
  const { couple, partner, disconnect } = useCoupleStore();
  const { items, enabled, local, saving, status, refresh, add } = useStory(user, space);
  const [today, setToday] = useState(() => localDay());
  React.useEffect(() => {
    const timer = setInterval(() => setToday(localDay()), 60000);
    return () => clearInterval(timer);
  }, []);
  const [query, setQuery] = useState('');
  const [isMemoryModalOpen, setIsMemoryModalOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newDate, setNewDate] = useState(today);
  const [error, setError] = useState('');
  const anniversary = couple?.anniversaryDate || profile?.anniversaryDate;
  const start = anniversary || items[items.length - 1]?.memoryDate;
  const counter = start && milestone(start, today);
  const memories = query.trim() ? timeline(items, query) : items;

  const handleAddMemory = async () => {
    if (!newTitle.trim()) return setError('Give your memory a title.');
    if (!validDay(newDate.trim(), localDay())) {
      return setError('Enter a real date in YYYY-MM-DD format, today or earlier.');
    }
    try {
      if (
        await add({
          title: newTitle.trim(),
          description: newDesc.trim(),
          memoryDate: newDate.trim(),
        })
      ) {
        setQuery('');
        setIsMemoryModalOpen(false);
      } else {
        setError('Timeline unavailable. Close this window and retry.');
      }
    } catch {
      setError('Could not save this memory. Please try again.');
    }
  };

  const handleDisconnect = () => {
    Alert.alert(
      'Disconnect Partner',
      'Are you sure you want to disconnect from your partner space? You can always create or join a new space later.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Disconnect',
          style: 'destructive',
          onPress: async () => {
            await disconnect();
            Alert.alert('Disconnected', 'You have left the couple space.');
          },
        },
      ]
    );
  };

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Our Story 💕</Text>
        <Text style={styles.headerSub}>Celebrate our journey and shared memories</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {/* Days Together Hero Card */}
        <Card style={styles.heroCard}>
          {counter ? (
            <>
              <Text style={styles.heroSub}>
                {anniversary ? 'DAYS TOGETHER' : 'DAYS SINCE OUR FIRST MEMORY'}
              </Text>
              <Text style={styles.heroDays}>{counter.days}</Text>
              <Text style={styles.heroAnniversary}>Since {start}</Text>
              <View style={styles.heroDivider} />
              <Text style={styles.heroUnit}>
                {counter.remaining === 0
                  ? 'Happy anniversary! ❤️'
                  : counter.remaining +
                    (counter.remaining === 1 ? ' day' : ' days') +
                    ' until the next anniversary'}
              </Text>
            </>
          ) : (
            <Text style={styles.heroUnit}>
              {enabled
                ? 'Your first memory starts the countdown ❤️'
                : 'Connect with your partner to start your story.'}
            </Text>
          )}
        </Card>

        {/* Couple Partner Cards */}
        <Text style={styles.sectionTitle}>Couple Partners</Text>
        <View style={styles.partnerCardsRow}>
          {/* My Card */}
          <Card style={styles.profileCard}>
            <Text style={styles.avatarEmoji}>🧑🏻‍🦰</Text>
            <Text style={styles.profileName}>{profile?.displayName || 'You'}</Text>
            <Badge label="You" variant="primary" style={{ marginTop: 4 }} />
          </Card>

          {/* Partner Card */}
          <Card style={styles.profileCard}>
            <Text style={styles.avatarEmoji}>🧑🏽</Text>
            <Text style={styles.profileName}>{partner?.displayName || 'Partner'}</Text>
            <Badge
              label={partner ? 'Connected ❤️' : 'Waiting...'}
              variant={partner ? 'lavender' : 'gold'}
              style={{ marginTop: 4 }}
            />
          </Card>
        </View>

        <View style={styles.memoriesHeader}>
          <Text style={styles.sectionTitle}>
            {local ? 'My memories' : 'Shared memories'} ({items.length})
          </Text>
          <Button
            title="+ Add"
            size="sm"
            variant="outline"
            disabled={!enabled || status !== 'ready'}
            onPress={() => {
              setNewTitle('');
              setNewDesc('');
              setNewDate(localDay());
              setError('');
              setIsMemoryModalOpen(true);
            }}
          />
        </View>
        {local && (
          <Text style={styles.memoryDesc}>Demo memories stay on this device for this account.</Text>
        )}
        {enabled && status === 'loading' && <Text>Loading memories…</Text>}
        {enabled && status === 'error' && (
          <Text accessibilityRole="alert" style={{ color: Colors.danger }}>
            Unable to load the latest memories.
          </Text>
        )}
        {enabled && (!local || status === 'error') && (
          <Button
            title={status === 'error' ? 'Retry' : 'Refresh timeline'}
            size="sm"
            variant="ghost"
            onPress={refresh}
          />
        )}
        {items.length > 0 && (
          <TextInput
            accessibilityLabel="Search memories"
            placeholder="Search by title, note or date"
            placeholderTextColor={Colors.textMuted}
            value={query}
            onChangeText={setQuery}
            style={styles.modalInput}
            clearButtonMode="while-editing"
          />
        )}
        {status === 'ready' && !memories.length && (
          <Card variant="soft">
            <Text style={styles.memoryDesc}>
              {items.length
                ? 'No matching memories.'
                : 'Tap + Add to save a moment you want to remember.'}
            </Text>
          </Card>
        )}
        {memories.map((mem) => (
          <Card key={mem.id} style={styles.memoryCard}>
            <View style={styles.memoryHeader}>
              <Text style={styles.memoryTitle}>{mem.title}</Text>
              <Text style={styles.memoryDate}>{mem.memoryDate}</Text>
            </View>
            {mem.description ? <Text style={styles.memoryDesc}>{mem.description}</Text> : null}
          </Card>
        ))}

        {/* Space Settings & Account Actions */}
        <Text style={[styles.sectionTitle, { marginTop: Spacing.lg }]}>
          Space & Account Settings
        </Text>
        <Card style={styles.settingsCard}>
          {couple && (
            <Button
              title="Disconnect Partner 💔"
              variant="outline"
              style={{ marginBottom: Spacing.sm }}
              textStyle={{ color: Colors.danger }}
              onPress={handleDisconnect}
            />
          )}
          <Button title="Sign Out of LoveVerse" variant="ghost" onPress={signOut} />
        </Card>
      </ScrollView>

      {/* Add Memory Modal */}
      <Modal
        visible={isMemoryModalOpen}
        animationType="slide"
        transparent
        onRequestClose={() => !saving && setIsMemoryModalOpen(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={{ flex: 1 }}
        >
          <ScrollView
            contentContainerStyle={styles.modalOverlay}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle}>Add a memory ❤️</Text>
              <TextInput
                placeholder="Memory Title (e.g. Our First Kiss)"
                placeholderTextColor={Colors.textMuted}
                maxLength={100}
                editable={!saving}
                value={newTitle}
                onChangeText={setNewTitle}
                style={styles.modalInput}
              />
              <TextInput
                placeholder="Memory Date (YYYY-MM-DD)"
                placeholderTextColor={Colors.textMuted}
                editable={!saving}
                value={newDate}
                onChangeText={setNewDate}
                style={styles.modalInput}
              />
              <TextInput
                placeholder="Description or feelings..."
                placeholderTextColor={Colors.textMuted}
                maxLength={2000}
                editable={!saving}
                value={newDesc}
                onChangeText={setNewDesc}
                multiline
                numberOfLines={3}
                style={[styles.modalInput, { height: 80 }]}
              />
              {!!error && (
                <Text accessibilityRole="alert" style={{ color: Colors.danger }}>
                  {error}
                </Text>
              )}
              <View style={{ flexDirection: 'row', gap: 10, marginTop: Spacing.sm }}>
                <Button
                  title="Cancel"
                  disabled={saving}
                  variant="outline"
                  style={{ flex: 1 }}
                  onPress={() => setIsMemoryModalOpen(false)}
                />
                <Button
                  title="Save"
                  loading={saving}
                  disabled={saving}
                  style={{ flex: 1 }}
                  onPress={handleAddMemory}
                />
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  header: {
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.sm,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: Colors.textDark,
  },
  headerSub: {
    fontSize: 12,
    color: Colors.textMuted,
    marginTop: 2,
  },
  content: {
    padding: Spacing.md,
    paddingBottom: Spacing.xl + 40,
  },
  heroCard: {
    alignItems: 'center',
    paddingVertical: Spacing.lg,
    backgroundColor: '#FFF0F5',
    borderWidth: 1.5,
    borderColor: '#FFD6E5',
  },
  heroSub: {
    fontSize: 11,
    fontWeight: '800',
    color: Colors.primary,
    letterSpacing: 1.5,
  },
  heroDays: {
    fontSize: 56,
    fontWeight: '900',
    color: Colors.deepPurple,
    marginVertical: Spacing.xs,
  },
  heroUnit: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textDark,
    letterSpacing: 1,
  },
  heroDivider: {
    width: 48,
    height: 2,
    backgroundColor: Colors.primarySoft,
    marginVertical: Spacing.sm,
  },
  heroAnniversary: {
    fontSize: 12,
    color: Colors.textMuted,
    fontStyle: 'italic',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.textDark,
    marginTop: Spacing.md,
    marginBottom: Spacing.xs,
    marginLeft: 4,
  },
  partnerCardsRow: {
    flexDirection: 'row',
    gap: 12,
  },
  profileCard: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: Spacing.md,
  },
  avatarEmoji: {
    fontSize: 40,
    marginBottom: 6,
  },
  profileName: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.textDark,
  },
  memoriesHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: Spacing.md,
    marginBottom: Spacing.xs,
  },
  memoryCard: {
    marginVertical: Spacing.xs,
  },
  memoryHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  memoryTitle: {
    flex: 1,
    fontSize: 15,
    fontWeight: '700',
    color: Colors.textDark,
  },
  memoryDate: {
    fontSize: 11,
    color: Colors.textMuted,
  },
  memoryDesc: {
    fontSize: 13,
    color: Colors.textMuted,
    lineHeight: 18,
  },
  settingsCard: {
    marginTop: Spacing.xs,
  },
  modalOverlay: {
    flexGrow: 1,
    backgroundColor: Colors.overlay,
    justifyContent: 'center',
    padding: Spacing.lg,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radii.xl,
    padding: Spacing.lg,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: Colors.textDark,
    marginBottom: Spacing.md,
    textAlign: 'center',
  },
  modalInput: {
    backgroundColor: Colors.background,
    borderWidth: 1.5,
    borderColor: Colors.border,
    borderRadius: Radii.md,
    padding: Spacing.md,
    fontSize: 14,
    color: Colors.textDark,
    marginBottom: Spacing.sm,
  },
});
