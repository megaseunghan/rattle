import { useState, useEffect } from 'react';
import {
  Modal, View, Text, StyleSheet, TouchableOpacity,
  ScrollView, TextInput, ActivityIndicator, Platform,
} from 'react-native';
import { confirmDiscard } from '../utils/confirmDiscard';
import { AppIcon } from '../icons/AppIcon';
import { Colors } from '../../constants/colors';

interface BulkCategoryModalProps {
  visible: boolean;
  items: { id: string; name: string }[];
  categories: string[];
  onConfirm: (ids: string[], category: string) => Promise<void>;
  onClose: () => void;
}

export function BulkCategoryModal({ visible, items, categories, onConfirm, onClose }: BulkCategoryModalProps) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [targetCategory, setTargetCategory] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (visible) {
      setSelectedIds(new Set(items.map(i => i.id)));
      setTargetCategory('');
      setNewCategory('');
    }
  }, [visible]);

  const isCustom = targetCategory === '__new__';
  const finalCategory = isCustom ? newCategory.trim() : targetCategory;
  const canConfirm = selectedIds.size > 0 && finalCategory.length > 0 && !saving;
  // 처음엔 모두 고른 상태라, 카테고리를 골랐거나 고른 항목을 바꿨으면 닫기 전에 묻는다(UX 검토 2번).
  const dirty = !saving && (targetCategory !== '' || newCategory.trim() !== '' || selectedIds.size !== items.length);
  function requestClose() {
    if (dirty) confirmDiscard(onClose); else onClose();
  }

  function toggleItem(id: string) {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelectedIds(prev =>
      prev.size === items.length ? new Set() : new Set(items.map(i => i.id))
    );
  }

  async function handleConfirm() {
    if (!canConfirm) return;
    setSaving(true);
    try {
      await onConfirm(Array.from(selectedIds), finalCategory);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet"
      // iOS pageSheet는 아래로 밀면 시트가 먼저 내려간 뒤 이 함수가 불려 되돌릴 수 없으니 그대로 닫는다. 묻는 건 Android 뒤로·닫기 단추.
      onRequestClose={Platform.OS === 'ios' ? onClose : requestClose}>
      <View style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity onPress={requestClose} style={styles.closeBtn} accessibilityRole="button" accessibilityLabel="일괄 분류 수정 닫기">
            <AppIcon name="close" size={20} color={Colors.gray600} />
          </TouchableOpacity>
          <View style={styles.headerCenter}>
            <Text style={styles.title}>미분류 일괄 수정</Text>
            <Text style={styles.headerCount}>{items.length}개 항목</Text>
          </View>
          <TouchableOpacity onPress={toggleAll} style={styles.selectAllBtn}>
            <Text style={styles.selectAllText}>
              {selectedIds.size === items.length ? '전체 해제' : '전체 선택'}
            </Text>
          </TouchableOpacity>
        </View>

        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
          <Text style={styles.sectionLabel}>적용할 카테고리</Text>
          <View style={styles.categoryGrid}>
            {categories.map(cat => (
              <TouchableOpacity
                key={cat}
                style={[styles.catChip, targetCategory === cat && styles.catChipActive]}
                onPress={() => setTargetCategory(cat)}
              >
                <Text style={[styles.catChipText, targetCategory === cat && styles.catChipTextActive]}>
                  {cat}
                </Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity
              style={[
                styles.catChip, 
                styles.customCatChip,
                isCustom && styles.catChipActive
              ]}
              onPress={() => setTargetCategory('__new__')}
            >
              <AppIcon
                name="add-circle-outline" 
                size={16} 
                color={isCustom ? Colors.white : Colors.primary} 
                style={{ marginRight: 4 }}
              />
              <Text style={[styles.catChipText, isCustom && styles.catChipTextActive]}>
                새 카테고리
              </Text>
            </TouchableOpacity>
          </View>

          {isCustom && (
            <View style={styles.newCatInputWrapper}>
              <TextInput
                style={styles.newCatInput}
                value={newCategory}
                onChangeText={setNewCategory}
                placeholder="새 카테고리 이름"
                placeholderTextColor={Colors.gray400}
                autoFocus
              />
              {newCategory.length > 0 && (
                <TouchableOpacity 
                  style={styles.clearInputBtn}
                  accessibilityRole="button"
                  accessibilityLabel="새 카테고리 이름 지우기"
                  onPress={() => setNewCategory('')}
                >
                  <AppIcon name="close-circle" size={18} color={Colors.gray300} />
                </TouchableOpacity>
              )}
            </View>
          )}

          <Text style={styles.sectionLabel}>수정할 항목 선택</Text>
          {items.map(item => {
            const checked = selectedIds.has(item.id);
            return (
              <TouchableOpacity
                key={item.id}
                style={[styles.itemRow, checked && styles.itemRowChecked]}
                onPress={() => toggleItem(item.id)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked }}
                activeOpacity={0.7}
              >
                <View style={[styles.checkbox, checked && styles.checkboxChecked]}>
                  {checked && <AppIcon name="checkmark" size={13} color={Colors.white} />}
                </View>
                <Text style={[styles.itemName, checked && styles.itemNameChecked]} numberOfLines={1}>
                  {item.name}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <View style={styles.footer}>
          <TouchableOpacity
            style={[styles.confirmBtn, !canConfirm && styles.confirmBtnDisabled]}
            onPress={handleConfirm}
            disabled={!canConfirm}
            accessibilityRole="button"
            accessibilityLabel={`${selectedIds.size}개에 ${finalCategory || '카테고리 선택'} 적용`}
            accessibilityState={{ disabled: !canConfirm, busy: saving }}
          >
            {saving
              ? <ActivityIndicator size="small" color={Colors.white} />
              : <Text style={styles.confirmBtnText}>
                  {selectedIds.size}개에 "{finalCategory || '카테고리 선택'}" 적용
                </Text>
            }
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas},

  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingVertical: 14,
    backgroundColor: Colors.homeCanvas, borderBottomWidth: 0, borderBottomColor: Colors.homeBorder,
  },
  closeBtn: {
    width: 44, height: 44, borderRadius: 14,
    backgroundColor: Colors.gray100, justifyContent: 'center', alignItems: 'center',
  },
  headerCenter: { alignItems: 'center', gap: 2, flex: 1, minWidth: 0, paddingHorizontal: 8 },
  title: { fontSize: 18, fontWeight: '700', color: Colors.black, textAlign: 'center' },
  headerCount: { fontSize: 13, color: Colors.gray500},
  selectAllBtn: {
    paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, backgroundColor: Colors.tinted, minHeight: 44, justifyContent: 'center' },
  selectAllText: { fontSize: 13, color: Colors.primary, fontWeight: '700' },

  scroll: { padding: 20, paddingBottom: 24 },

  sectionLabel: {
    fontSize: 13, fontWeight: '700', color: Colors.gray500,
    marginTop: 16, marginBottom: 10,
  },

  categoryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  catChip: {
    paddingHorizontal: 14, paddingVertical: 8, borderRadius: 14,
    backgroundColor: Colors.white, borderWidth: 1.5, borderColor: Colors.homeBorder,
    flexDirection: 'row', alignItems: 'center', minHeight: 44, justifyContent: 'center' },
  customCatChip: {
    borderStyle: 'dashed',
    borderColor: Colors.primary + '80',
    backgroundColor: Colors.tinted,
  },
  catChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  catChipText: { fontSize: 14, fontWeight: '600', color: Colors.gray600 },
  catChipTextActive: { color: Colors.white },

  newCatInputWrapper: {
    marginTop: 10,
    position: 'relative',
    justifyContent: 'center',
  },
  newCatInput: {
    borderWidth: 1.5, borderColor: Colors.primary,
    borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11,
    paddingRight: 44,
    fontSize: 14, color: Colors.black, backgroundColor: Colors.white,
  },
  clearInputBtn: {
    position: 'absolute',
    right: 0,
    width: 44,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },

  itemRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: Colors.white, borderRadius: 20,
    padding: 16, marginBottom: 8,

       borderWidth: 1, borderColor: Colors.homeBorder },
  itemRowChecked: { backgroundColor: Colors.tinted },
  checkbox: {
    width: 22, height: 22, borderRadius: 7,
    borderWidth: 2, borderColor: Colors.gray200,
    justifyContent: 'center', alignItems: 'center', backgroundColor: Colors.white,
  },
  checkboxChecked: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  itemName: { flex: 1, fontSize: 15, fontWeight: '500', color: Colors.black },
  itemNameChecked: { fontWeight: '600', color: Colors.dark },

  footer: {
    padding: 20, paddingBottom: 24,
    backgroundColor: Colors.white, borderTopWidth: 1, borderTopColor: Colors.homeBorder,
  },
  confirmBtn: {
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 16, minHeight: 48 },
  confirmBtnDisabled: { opacity: 0.4 },
  confirmBtnText: { color: Colors.white, fontSize: 15, fontWeight: '700' },
});
