import { useState, useMemo, useEffect } from 'react';
import {
  Modal, View, Text, StyleSheet,
  TouchableOpacity, ScrollView, ActivityIndicator,
} from 'react-native';
import { AppIcon } from '../icons/AppIcon';
import { Colors } from '../../constants/colors';
import { TossCatalogItem } from '../../types';

interface CatalogImportModalProps {
  visible: boolean;
  items: TossCatalogItem[];
  onConfirm: (selectedItems: TossCatalogItem[]) => Promise<void>;
  onClose: () => void;
}

export function CatalogImportModal({ visible, items, onConfirm, onClose }: CatalogImportModalProps) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set(items.map(i => i.itemId)));
  const [importing, setImporting] = useState(false);

  // items는 의존성에서 의도적으로 제외: visible이 true가 되는 시점에만 선택 초기화
  useEffect(() => {
    if (visible) setSelectedIds(new Set(items.map(i => i.itemId)));
  }, [visible]);

  const grouped = useMemo(() => {
    const map = new Map<string, TossCatalogItem[]>();
    for (const item of items) {
      const cat = item.categoryName || '미분류';
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat)!.push(item);
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [items]);

  const allSelected = items.length > 0 && selectedIds.size === items.length;

  function toggleAll() {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(items.map(i => i.itemId)));
    }
  }

  function toggleItem(itemId: string) {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(itemId)) {
        next.delete(itemId);
      } else {
        next.add(itemId);
      }
      return next;
    });
  }

  async function handleConfirm() {
    const selected = items.filter(i => selectedIds.has(i.itemId));
    if (selected.length === 0) return;
    setImporting(true);
    try {
      await onConfirm(selected);
    } finally {
      setImporting(false);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={styles.container}>
        {/* 헤더 */}
        <View style={styles.header}>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn} accessibilityRole="button" accessibilityLabel="레시피 가져오기 닫기">
            <AppIcon name="close" size={20} color={Colors.gray600} />
          </TouchableOpacity>
          <View style={styles.headerCenter}>
            <Text style={styles.title}>레시피로 가져오기</Text>
            {items.length > 0 && (
              <Text style={styles.headerCount}>{items.length}개 품목</Text>
            )}
          </View>
          <TouchableOpacity onPress={toggleAll} style={styles.selectAllBtn}>
            <Text style={styles.selectAllText}>{allSelected ? '전체 해제' : '전체 선택'}</Text>
          </TouchableOpacity>
        </View>

        {/* 품목 목록 */}
        <ScrollView keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
        >
          {grouped.length === 0 ? (
            <View style={styles.emptyState}>
              <View style={styles.emptyIconBg}>
                <AppIcon name="restaurant-outline" size={26} color={Colors.gray400} />
              </View>
              <Text style={styles.emptyText}>가져올 항목이 없습니다.</Text>
            </View>
          ) : (
            grouped.map(([category, catItems]) => (
              <View key={category}>
                <Text style={styles.categoryHeader}>{category}</Text>
                {catItems.map(item => {
                  const checked = selectedIds.has(item.itemId);
                  return (
                    <TouchableOpacity
                      key={item.itemId}
                      style={[styles.itemRow, checked && styles.itemRowChecked]}
                      onPress={() => toggleItem(item.itemId)}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked }}
                      activeOpacity={0.7}
                    >
                      <View style={[styles.checkbox, checked && styles.checkboxChecked]}>
                        {checked && <AppIcon name="checkmark" size={13} color={Colors.white} />}
                      </View>
                      <View style={styles.itemInfo}>
                        <Text style={[styles.itemName, checked && styles.itemNameChecked]}>
                          {item.itemName}
                        </Text>
                        <Text style={styles.itemPrice}>
                          {item.price.toLocaleString('ko-KR')}원
                        </Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ))
          )}
        </ScrollView>

        {/* 하단 확인 버튼 */}
        <View style={styles.footer}>
          <TouchableOpacity
            style={[styles.confirmBtn, (importing || selectedIds.size === 0) && styles.confirmBtnDisabled]}
            onPress={handleConfirm}
            disabled={importing || selectedIds.size === 0}
            accessibilityRole="button"
            accessibilityLabel={`선택한 ${selectedIds.size}개 품목 가져오기`}
            accessibilityState={{ disabled: importing || selectedIds.size === 0, busy: importing }}
          >
            {importing
              ? <ActivityIndicator size="small" color={Colors.white} />
              : (
                <>
                  <AppIcon name="checkmark-circle-outline" size={18} color={Colors.white} />
                  <Text style={styles.confirmBtnText}>가져오기 ({selectedIds.size}개)</Text>
                </>
              )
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
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
    backgroundColor: Colors.homeCanvas,
    borderBottomWidth: 0,
    borderBottomColor: Colors.homeBorder,
  },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: Colors.gray100,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerCenter: { alignItems: 'center', gap: 2, flex: 1, minWidth: 0, paddingHorizontal: 8 },
  title: { fontSize: 18, fontWeight: '700', color: Colors.black, textAlign: 'center' },
  headerCount: { fontSize: 13, color: Colors.gray500},
  selectAllBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: Colors.tinted, minHeight: 44, justifyContent: 'center' },
  selectAllText: { fontSize: 13, color: Colors.primary, fontWeight: '700' },

  list: { paddingHorizontal: 20, paddingBottom: 24 },

  categoryHeader: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.gray500,
    marginTop: 20,
    marginBottom: 8,

  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: Colors.white,
    borderRadius: 20,
    padding: 16,
    marginBottom: 8,

     borderWidth: 1, borderColor: Colors.homeBorder },
  itemRowChecked: {
    backgroundColor: Colors.tinted,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: Colors.gray200,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: Colors.white,
  },
  checkboxChecked: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  itemInfo: { flex: 1, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  itemName: { fontSize: 15, fontWeight: '500', color: Colors.black, flex: 1 },
  itemNameChecked: { fontWeight: '600', color: Colors.dark },
  itemPrice: { fontSize: 14, color: Colors.gray500, marginLeft: 8, fontWeight: '500' },

  footer: {
    padding: 20,
    paddingBottom: 24,
    backgroundColor: Colors.white,
    borderTopWidth: 1,
    borderTopColor: Colors.homeBorder,
  },
  confirmBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.primary,
    borderRadius: 14,
    paddingVertical: 16, minHeight: 48 },
  confirmBtnDisabled: { opacity: 0.5 },
  confirmBtnText: { color: Colors.white, fontSize: 16, fontWeight: '700' },

  emptyState: { alignItems: 'center', paddingVertical: 48 },
  emptyIconBg: {
    width: 64,
    height: 64,
    borderRadius: 20,
    backgroundColor: Colors.gray100,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 14,
  },
  emptyText: { fontSize: 15, color: Colors.gray500, fontWeight: '500' },
});
