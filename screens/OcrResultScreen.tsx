import React, { useEffect, useRef, useState } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, RouteProp } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { recognizeText } from '@infinitered/react-native-mlkit-text-recognition';
import { useTodosContext } from '../navigation/TodosContext';
import { Category } from '../types';
import { Colors, CategoryColors } from '../theme/colors';
import { Spacing } from '../theme/spacing';
import PrimaryButton from '../components/PrimaryButton';
import { RootStackParamList } from '../navigation/RootNavigator';

type OcrResultNavProp = NativeStackNavigationProp<RootStackParamList>;
type OcrResultRouteProp = RouteProp<RootStackParamList, 'OcrResult'>;

type OcrItem = {
  id: string;
  text: string;
  category: Category;
  checked: boolean;
  date?: string; // 'YYYY-MM-DD', 사진 속에서 날짜를 찾았을 때만 채워짐
  memo?: string; // 항목의 첫 줄(제목) 아래에 딸려 있던 나머지 줄들
};

type OcrGroup = { title: string; memo?: string };

type ScanStatus = 'scanning' | 'success' | 'failed';

type OcrLine = { text: string; top: number; bottom: number };

// ML Kit이 나눠준 "블록" 경계를 그대로 믿지 않고, 줄 사이의 세로 간격(여백)을 직접 보고
// 다시 묶는다. 같은 메모/항목 안의 줄들은 간격이 좁고, 다음 항목으로 넘어갈 땐 간격이 넓다는
// 점을 이용해서 "제목 + 날짜 + 하위 메모"를 하나의 항목으로 합친다.
function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function groupLinesByProximity(blocks: { lines: { text: string; frame: { top: number; bottom: number } }[] }[]): OcrGroup[] {
  const flat: OcrLine[] = blocks
    .flatMap(block => block.lines)
    .map(line => ({ text: line.text.trim(), top: line.frame.top, bottom: line.frame.bottom }))
    .filter(line => line.text.length > 0)
    .sort((a, b) => a.top - b.top);

  if (flat.length <= 1) return flat.map(l => ({ title: l.text }));

  const heights = flat.map(l => l.bottom - l.top).filter(h => h > 0);
  const avgHeight = heights.length ? heights.reduce((a, b) => a + b, 0) / heights.length : 20;

  // 줄과 줄 사이의 실제 간격들을 모아서, "같은 항목 안의 줄 간격"보다 눈에 띄게 넓은 지점을
  // 다음 항목의 시작으로 본다. 손글씨 노트처럼 빈 줄이 넉넉한 경우와, 타이핑한 메모처럼
  // 줄 간격이 촘촘한 경우 둘 다에서 통하도록, 고정 배율 대신 실제 간격의 중앙값 기준으로 정함.
  const gaps: number[] = [];
  for (let i = 1; i < flat.length; i++) {
    gaps.push(flat[i].top - flat[i - 1].bottom);
  }
  const medianGap = median(gaps.filter(g => g > 0));
  const threshold = Math.min(avgHeight * 3, Math.max(avgHeight * 0.9, medianGap * 2.2));

  const groups: OcrLine[][] = [[flat[0]]];
  for (let i = 1; i < flat.length; i++) {
    const current = groups[groups.length - 1];
    const prevBottom = Math.max(...current.map(l => l.bottom));
    if (flat[i].top - prevBottom >= threshold) {
      groups.push([flat[i]]);
    } else {
      current.push(flat[i]);
    }
  }

  // 각 그룹의 첫 줄(보통 제목+날짜)은 제목으로, 그 아래 딸려 있던 줄들은 메모로 분리
  return groups.map(group => {
    const sorted = group.sort((a, b) => a.top - b.top);
    const [first, ...rest] = sorted;
    const memo = rest.map(l => l.text).join('\n');
    return { title: first.text, memo: memo || undefined };
  });
}

// "11/29", "12.16" 같은 손글씨 날짜 표기를 찾아서 'YYYY-MM-DD'로 변환.
// 연도는 안 적혀있으니 올해로 가정하되, 이미 많이 지난 날짜(3개월 이상 과거)면 내년으로 간주.
function extractDateFromText(text: string): string | undefined {
  const match = text.match(/\b(\d{1,2})[./](\d{1,2})\b/);
  if (!match) return undefined;

  const month = parseInt(match[1], 10);
  const day = parseInt(match[2], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;

  const now = new Date();
  let year = now.getFullYear();
  const candidate = new Date(year, month - 1, day);

  const threeMonthsAgo = new Date(now);
  threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);
  if (candidate < threeMonthsAgo) {
    year += 1;
  }

  const pad2 = (n: number) => String(n).padStart(2, '0');
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export default function OcrResultScreen() {
  const navigation = useNavigation<OcrResultNavProp>();
  const route = useRoute<OcrResultRouteProp>();
  const { addTodo, categories } = useTodosContext();
  const defaultCategory: Category = categories[0] ?? '기타';

  const [status, setStatus] = useState<ScanStatus>('scanning');
  const [items, setItems] = useState<OcrItem[]>([]);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [categoryPickerFor, setCategoryPickerFor] = useState<string | null>(null);
  const ranForPhoto = useRef<string | null>(null);

  useEffect(() => {
    const photoUri = route.params?.photoUri;
    if (!photoUri || ranForPhoto.current === photoUri) return;
    ranForPhoto.current = photoUri;

    let cancelled = false;
    setStatus('scanning');
    const startedAt = Date.now();

    (async () => {
      try {
        const result = await recognizeText(photoUri);
        if (cancelled) return;
        const seconds = (Date.now() - startedAt) / 1000;

        // 줄 사이 세로 간격을 보고 "제목 + 날짜 + 하위 메모"를 한 항목으로 묶고,
        // 첫 줄은 제목으로, 그 아래 딸린 줄들은 메모로 나눔
        const groups = groupLinesByProximity(result.blocks);

        if (groups.length === 0) {
          setElapsedSec(seconds);
          setStatus('failed');
          return;
        }

        setItems(
          groups.map((group, index) => ({
            id: `${startedAt}-${index}`,
            text: group.title,
            memo: group.memo,
            category: defaultCategory,
            checked: true,
            date: extractDateFromText([group.title, group.memo].filter(Boolean).join(' ')),
          })),
        );
        setElapsedSec(seconds);
        setStatus('success');
      } catch {
        if (cancelled) return;
        setElapsedSec((Date.now() - startedAt) / 1000);
        setStatus('failed');
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.params?.photoUri]);

  const checkedCount = items.filter(i => i.checked).length;

  const toggleCheck = (id: string) => {
    setItems(prev =>
      prev.map(i => (i.id === id ? { ...i, checked: !i.checked } : i))
    );
  };

  const updateText = (id: string, text: string) => {
    setItems(prev => prev.map(i => (i.id === id ? { ...i, text } : i)));
  };

  const updateCategory = (id: string, category: Category) => {
    setItems(prev => prev.map(i => (i.id === id ? { ...i, category } : i)));
    setCategoryPickerFor(null);
  };

  const removeItem = (id: string) => {
    setItems(prev => prev.filter(i => i.id !== id));
  };

  const addItem = () => {
    const newId = `${Date.now()}`;
    setItems(prev => [
      ...prev,
      { id: newId, text: '', category: defaultCategory, checked: true },
    ]);
  };

  const handleSave = () => {
    const toSave = items.filter(i => i.checked && i.text.trim());
    if (toSave.length === 0) {
      Alert.alert('저장 실패', '저장할 항목을 선택하거나 내용을 입력해 주세요.');
      return;
    }
    toSave.forEach(item =>
      addTodo({ title: item.text.trim(), category: item.category, date: item.date, memo: item.memo }),
    );
    Alert.alert('저장 완료', `${toSave.length}개의 할 일을 추가했어요.`, [
      { text: '확인', onPress: () => navigation.navigate('Tabs') },
    ]);
  };

  const retakePhoto = () => navigation.goBack();
  const enterManually = () => navigation.navigate('TodoForm', {});

  return (
    <SafeAreaView style={styles.safe}>
      {/* 헤더 */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>인식 결과 편집</Text>
        <View style={{ width: 24 }} />
      </View>

      {status === 'scanning' && (
        <View style={styles.centerWrap}>
          <ActivityIndicator size="large" color={Colors.primary} />
          <Text style={styles.scanningText}>사진에서 글자를 인식하고 있어요…</Text>
        </View>
      )}

      {status === 'failed' && (
        <View style={styles.centerWrap}>
          <Ionicons name="alert-circle-outline" size={48} color={Colors.red} />
          <Text style={styles.failedTitle}>글자를 인식하지 못했어요</Text>
          <Text style={styles.failedDesc}>
            사진을 더 밝고 선명하게 촬영해 주세요.{'\n'}손글씨가 흐리거나 기울어지면 인식이 어려울 수 있어요.
          </Text>
          <View style={styles.failedBtnRow}>
            <TouchableOpacity style={styles.retakeBtn} onPress={retakePhoto} activeOpacity={0.8}>
              <Text style={styles.retakeBtnText}>다시 촬영</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.manualBtn} onPress={enterManually} activeOpacity={0.8}>
              <Text style={styles.manualBtnText}>직접 입력</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {status === 'success' && (
        <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          {/* 인식 정보 카드 */}
          <View style={styles.ocrInfoCard}>
            <View style={styles.ocrInfoHeader}>
              <View style={styles.ocrBadge}>
                <Text style={styles.ocrBadgeText}>AI 인식 완료</Text>
              </View>
              <Text style={styles.ocrStatus}>기기에서 바로 인식했어요</Text>
            </View>
            <View style={styles.ocrProgressRow}>
              <Text style={styles.ocrProgressText}>인식된 항목을 확인하고 수정해 보세요.</Text>
              <Text style={styles.ocrTime}>{elapsedSec.toFixed(1)}초</Text>
            </View>
            {/* 진행바 (완료) */}
            <View style={styles.progressBarBg}>
              <View style={styles.progressBarFill} />
            </View>
          </View>

          {/* 인식된 항목 */}
          <Text style={styles.sectionLabel}>인식된 항목 선택</Text>

          <View style={styles.itemList}>
            {items.map(item => {
              const catColor = CategoryColors[item.category] ?? CategoryColors['기타'];
              return (
                <View key={item.id} style={styles.itemRow}>
                  {/* 체크박스 */}
                  <TouchableOpacity
                    onPress={() => toggleCheck(item.id)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <View style={[styles.checkbox, item.checked && styles.checkboxDone]}>
                      {item.checked && <Ionicons name="checkmark" size={12} color="#FFFFFF" />}
                    </View>
                  </TouchableOpacity>

                  {/* 텍스트 */}
                  <TextInput
                    style={styles.itemInput}
                    value={item.text}
                    onChangeText={text => updateText(item.id, text)}
                    placeholder="할 일 입력"
                    placeholderTextColor={Colors.textTertiary}
                  />

                  {/* 사진에서 찾은 날짜 (있을 때만) */}
                  {item.date && (
                    <Text style={styles.dateBadge}>
                      {item.date.slice(5).replace('-', '/')}
                    </Text>
                  )}

                  {/* 카테고리 칩 */}
                  <TouchableOpacity
                    style={[styles.catChip, { backgroundColor: catColor.bg }]}
                    onPress={() => setCategoryPickerFor(categoryPickerFor === item.id ? null : item.id)}
                    activeOpacity={0.7}
                  >
                    <Text style={[styles.catChipText, { color: catColor.color }]}>{item.category}</Text>
                  </TouchableOpacity>

                  {/* 삭제 */}
                  <TouchableOpacity
                    onPress={() => removeItem(item.id)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons name="trash-outline" size={18} color={Colors.red} />
                  </TouchableOpacity>

                  {/* 제목 아래 딸려있던 메모 (저장 시 메모로 들어감) */}
                  {item.memo && (
                    <Text style={styles.memoPreview} numberOfLines={3}>
                      {item.memo}
                    </Text>
                  )}

                  {/* 카테고리 선택기 */}
                  {categoryPickerFor === item.id && (
                    <View style={styles.categoryPicker}>
                      {categories.map(cat => {
                        const cc = CategoryColors[cat] ?? CategoryColors['기타'];
                        return (
                          <TouchableOpacity
                            key={cat}
                            style={[styles.pickerOption, { backgroundColor: cc.bg }]}
                            onPress={() => updateCategory(item.id, cat)}
                            activeOpacity={0.7}
                          >
                            <Text style={[styles.pickerOptionText, { color: cc.color }]}>{cat}</Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  )}
                </View>
              );
            })}
          </View>

          {/* 항목 추가 버튼 */}
          <TouchableOpacity style={styles.addItemBtn} onPress={addItem} activeOpacity={0.7}>
            <Ionicons name="add-circle-outline" size={18} color={Colors.primary} />
            <Text style={styles.addItemBtnText}>+ 항목 추가</Text>
          </TouchableOpacity>

          {/* 저장 버튼 */}
          <View style={styles.saveWrap}>
            <PrimaryButton
              label={`선택한 ${checkedCount}개 저장`}
              onPress={handleSave}
              disabled={checkedCount === 0}
            />
          </View>

          <View style={{ height: 40 }} />
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.screenHorizontal,
    paddingVertical: 14,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  headerTitle: { fontSize: 17, fontWeight: '600', color: Colors.textPrimary },
  centerWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    gap: 12,
  },
  scanningText: { fontSize: 14, color: Colors.textSecondary },
  failedTitle: { fontSize: 17, fontWeight: '600', color: Colors.textPrimary, marginTop: 4 },
  failedDesc: { fontSize: 14, color: Colors.textSecondary, textAlign: 'center', lineHeight: 20 },
  failedBtnRow: { flexDirection: 'row', gap: 12, marginTop: 12, width: '100%' },
  retakeBtn: {
    flex: 1,
    height: 48,
    borderRadius: Spacing.buttonRadius,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retakeBtnText: { fontSize: 15, fontWeight: '600', color: '#FFFFFF' },
  manualBtn: {
    flex: 1,
    height: 48,
    borderRadius: Spacing.buttonRadius,
    backgroundColor: Colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  manualBtnText: { fontSize: 15, fontWeight: '600', color: Colors.textSecondary },
  ocrInfoCard: {
    margin: Spacing.screenHorizontal,
    backgroundColor: Colors.primary,
    borderRadius: Spacing.cardRadius,
    padding: 16,
    gap: 10,
  },
  ocrInfoHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  ocrBadge: {
    backgroundColor: Colors.blue,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  ocrBadgeText: { fontSize: 11, fontWeight: '700', color: '#FFFFFF' },
  ocrStatus: { fontSize: 13, color: '#9DB4CB' },
  ocrProgressRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  ocrProgressText: { fontSize: 14, color: '#FFFFFF' },
  ocrTime: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
  progressBarBg: {
    height: 6,
    backgroundColor: 'rgba(255,255,255,0.2)',
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressBarFill: { height: '100%', width: '100%', backgroundColor: '#FFFFFF', borderRadius: 3 },
  sectionLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.textSecondary,
    paddingHorizontal: Spacing.screenHorizontal,
    marginBottom: 8,
  },
  itemList: {
    marginHorizontal: Spacing.screenHorizontal,
    backgroundColor: Colors.surface,
    borderRadius: Spacing.cardRadius,
    borderWidth: 1,
    borderColor: Colors.border,
    overflow: 'visible',
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
    position: 'relative',
    flexWrap: 'wrap',
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: Colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxDone: { backgroundColor: Colors.blue, borderColor: Colors.blue },
  itemInput: {
    flex: 1,
    fontSize: 14,
    color: Colors.textPrimary,
    paddingVertical: 0,
    minWidth: 80,
  },
  dateBadge: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  memoPreview: {
    width: '100%',
    marginLeft: 30,
    fontSize: 12,
    color: Colors.textTertiary,
    marginTop: -2,
  },
  catChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  catChipText: { fontSize: 12, fontWeight: '600' },
  categoryPicker: {
    position: 'absolute',
    right: 40,
    top: 44,
    backgroundColor: Colors.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 8,
    gap: 6,
    zIndex: 100,
    flexDirection: 'row',
    flexWrap: 'wrap',
    width: 220,
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 5,
  },
  pickerOption: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  pickerOptionText: { fontSize: 12, fontWeight: '600' },
  addItemBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 16,
    marginHorizontal: Spacing.screenHorizontal,
    marginTop: 8,
  },
  addItemBtnText: { fontSize: 14, fontWeight: '600', color: Colors.primary },
  saveWrap: {
    paddingHorizontal: Spacing.screenHorizontal,
    marginTop: 8,
  },
});
