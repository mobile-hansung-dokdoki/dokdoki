import React, { useEffect, useState } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  Dimensions,
  AppState,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useTodosContext } from '../navigation/TodosContext';
import { Todo } from '../types';
import { Colors } from '../theme/colors';
import { Spacing } from '../theme/spacing';
import { CategoryColors } from '../theme/colors';
import { RootStackParamList } from '../navigation/RootNavigator';
import { relativeDayLabel, subscribeLocalDate, todayString } from '../utils/date';

const CELL_HEIGHT = 44;

const DAY_LABELS = ['일', '월', '화', '수', '목', '금', '토'];

function padDate(y: number, m: number, d: number): string {
  const mm = String(m).padStart(2, '0');
  const dd = String(d).padStart(2, '0');
  return `${y}-${mm}-${dd}`;
}

function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function getFirstDayOfWeek(year: number, month: number): number {
  return new Date(year, month - 1, 1).getDay();
}

function formatSelectedDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const dayOfWeek = DAY_LABELS[date.getDay()];
  return `${m}월 ${d}일 (${dayOfWeek})`;
}

type CalendarNavProp = NativeStackNavigationProp<RootStackParamList>;

export default function CalendarScreen() {
  const navigation = useNavigation<CalendarNavProp>();
  const { todos, toggleTodo } = useTodosContext();

  const [today, setToday] = useState(todayString);
  const todayParts = today.split('-').map(Number);
  const [currentYear, setCurrentYear] = useState(todayParts[0]);
  const [currentMonth, setCurrentMonth] = useState(todayParts[1]);
  const [selectedDate, setSelectedDate] = useState(today);

  useEffect(() => subscribeLocalDate(setToday, refresh => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') refresh();
    });
    return () => subscription.remove();
  }), []);

  const handlePrevMonth = () => {
    if (currentMonth === 1) {
      setCurrentYear(y => y - 1);
      setCurrentMonth(12);
    } else {
      setCurrentMonth(m => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (currentMonth === 12) {
      setCurrentYear(y => y + 1);
      setCurrentMonth(1);
    } else {
      setCurrentMonth(m => m + 1);
    }
  };

  const handleTodayPress = () => {
    const t = todayString();
    setToday(t);
    const [y, m] = t.split('-').map(Number);
    setCurrentYear(y);
    setCurrentMonth(m);
    setSelectedDate(t);
  };

  const daysInMonth = getDaysInMonth(currentYear, currentMonth);
  const firstDayOfWeek = getFirstDayOfWeek(currentYear, currentMonth);

  const cells: (number | null)[] = [
    ...Array(firstDayOfWeek).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  // 행 단위 렌더링 (7열 고정) — flexWrap의 소수점 너비 오차 방지
  const rows: (number | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) {
    const row = cells.slice(i, i + 7);
    while (row.length < 7) row.push(null);
    rows.push(row);
  }

  // 날짜별 할 일 계산 (실제 todos 사용)
  // 날짜 없는 할 일은 홈 화면의 '오늘의 할 일'과 똑같이 '오늘'에 속하는 것으로 본다.
  // 그렇지 않으면 날짜를 안 적은 할 일이 캘린더 어느 날짜에도 안 보이게 된다.
  const getTodosForDate = (dateStr: string): Todo[] =>
    todos.filter(t => (t.date ? t.date === dateStr : dateStr === today));

  const selectedTodos = getTodosForDate(selectedDate);

  return (
    <SafeAreaView style={styles.safe}>
      {/* 헤더 */}
      <View style={styles.header}>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>캘린더</Text>
        </View>
        <TouchableOpacity style={styles.headerRight} onPress={handleTodayPress}>
          <Text style={styles.todayBtn}>{relativeDayLabel(selectedDate, today)}</Text>
        </TouchableOpacity>
      </View>

      <ScrollView showsVerticalScrollIndicator={false}>
        {/* 월 네비게이션 */}
        <View style={styles.monthNav}>
          <TouchableOpacity onPress={handlePrevMonth} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Ionicons name="chevron-back" size={20} color={Colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.monthLabel}>{currentYear}년 {currentMonth}월</Text>
          <TouchableOpacity onPress={handleNextMonth} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Ionicons name="chevron-forward" size={20} color={Colors.textPrimary} />
          </TouchableOpacity>
        </View>

        {/* 요일 헤더 */}
        <View style={styles.dayRow}>
          {DAY_LABELS.map((d, i) => (
            <View key={d} style={styles.dayCell}>
              <Text style={[
                styles.dayLabel,
                i === 0 && styles.dayLabelSun,
                i === 6 && styles.dayLabelSat,
              ]}>
                {d}
              </Text>
            </View>
          ))}
        </View>

        {/* 달력 그리드 — 행 단위 렌더링 */}
        <View style={styles.grid}>
          {rows.map((row, rowIdx) => (
            <View key={rowIdx} style={styles.calRow}>
              {row.map((day, colIdx) => {
                if (day === null) {
                  return <View key={`e-${rowIdx}-${colIdx}`} style={styles.cell} />;
                }
                const dateStr = padDate(currentYear, currentMonth, day);
                const isSelected = dateStr === selectedDate;
                const isToday = dateStr === today;
                const hasTodos = getTodosForDate(dateStr).length > 0;
                return (
                  <TouchableOpacity
                    key={dateStr}
                    style={styles.cell}
                    onPress={() => setSelectedDate(dateStr)}
                    activeOpacity={0.7}
                  >
                    <View style={[
                      styles.dayCircle,
                      isSelected && !isToday && styles.dayCircleSelected,
                      isToday && styles.dayCircleToday,
                    ]}>
                      <Text style={[
                        styles.dayNum,
                        isSelected && !isToday && styles.dayNumSelected,
                        !isSelected && colIdx === 0 && styles.dayNumSun,
                        !isSelected && colIdx === 6 && styles.dayNumSat,
                        isToday && styles.dayNumToday,
                      ]}>
                        {day}
                      </Text>
                    </View>
                    {hasTodos && !isSelected && <View style={styles.dot} />}
                  </TouchableOpacity>
                );
              })}
            </View>
          ))}
        </View>

        {/* 선택된 날짜 섹션 */}
        <View style={styles.selectedSection}>
          <View style={styles.selectedHeader}>
            <Text style={styles.selectedDateText}>{formatSelectedDate(selectedDate)}</Text>
            <Text style={styles.selectedCount}>{selectedTodos.length}개의 할 일</Text>
          </View>

          {selectedTodos.length === 0 ? (
            <View style={styles.emptyWrap}>
              <Ionicons name="calendar-outline" size={40} color={Colors.textTertiary} />
              <Text style={styles.emptyText}>이날의 할 일이 없어요</Text>
            </View>
          ) : (
            <View style={styles.todoListCard}>
              {selectedTodos.map((item, idx) => {
                const catColor = CategoryColors[item.category] ?? CategoryColors['기타'];
                return (
                  <TouchableOpacity
                    key={item.id}
                    style={[styles.todoRow, idx < selectedTodos.length - 1 && styles.todoRowBorder]}
                    onPress={() => navigation.navigate('TodoForm', { todo: item })}
                    activeOpacity={0.7}
                  >
                    {item.time !== undefined && (
                      <Text style={styles.todoTime}>{item.time}</Text>
                    )}
                    <TouchableOpacity
                      onPress={() => toggleTodo(item.id)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <View style={[styles.checkCircle, item.done && styles.checkCircleDone]}>
                        {item.done && (
                          <Ionicons name="checkmark" size={12} color="#FFFFFF" />
                        )}
                      </View>
                    </TouchableOpacity>
                    <View style={styles.todoTextWrap}>
                      <Text style={[styles.todoTitle, item.done && styles.todoTitleDone]} numberOfLines={1}>
                        {item.title}
                      </Text>
                      {!!item.memo && (
                        <Text style={styles.todoMemo} numberOfLines={1}>
                          {item.memo.replace(/\n/g, ' · ')}
                        </Text>
                      )}
                    </View>
                    <View style={[styles.catDot, { backgroundColor: catColor.color }]} />
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </View>

        <View style={{ height: 100 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.screenHorizontal,
    paddingTop: 8,
    paddingBottom: 12,
  },
  headerCenter: { flex: 1, alignItems: 'center' },
  headerTitle: { fontSize: 17, fontWeight: '700', color: Colors.textPrimary },
  headerRight: { position: 'absolute', right: Spacing.screenHorizontal },
  todayBtn: { fontSize: 14, fontWeight: '600', color: Colors.blue },
  monthNav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    paddingVertical: 8,
  },
  monthLabel: { fontSize: 16, fontWeight: '700', color: Colors.textPrimary, minWidth: 100, textAlign: 'center' },
  dayRow: {
    flexDirection: 'row',
    paddingHorizontal: Spacing.screenHorizontal,
    marginBottom: 4,
  },
  dayCell: { flex: 1, alignItems: 'center' },
  dayLabel: { fontSize: 12, fontWeight: '600', color: Colors.textSecondary },
  dayLabelSun: { color: Colors.red },
  dayLabelSat: { color: Colors.blue },
  grid: { paddingHorizontal: Spacing.screenHorizontal },
  calRow: { flexDirection: 'row' },
  cell: {
    flex: 1,
    height: CELL_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: Colors.background,
    borderWidth: 0,
    borderColor: 'transparent',
  },
  dayCircleSelected: { backgroundColor: Colors.primary },
  dayCircleToday: { borderWidth: 2, borderColor: Colors.blue },
  dayNum: { fontSize: 14, color: Colors.textPrimary },
  dayNumSelected: { color: '#FFFFFF', fontWeight: '700' },
  dayNumToday: { color: Colors.blue, fontWeight: '700' },
  dayNumSun: { color: Colors.red },
  dayNumSat: { color: Colors.blue },
  dot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: Colors.primary,
    marginTop: 2,
  },
  selectedSection: {
    marginTop: 16,
    paddingHorizontal: Spacing.screenHorizontal,
  },
  selectedHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  selectedDateText: { fontSize: 16, fontWeight: '700', color: Colors.textPrimary },
  selectedCount: { fontSize: 13, color: Colors.textSecondary },
  emptyWrap: { alignItems: 'center', paddingVertical: 40, gap: 10 },
  emptyText: { fontSize: 14, color: Colors.textTertiary },
  todoListCard: {
    backgroundColor: Colors.surface,
    borderRadius: Spacing.cardRadius,
    borderWidth: 1,
    borderColor: Colors.border,
    overflow: 'hidden',
  },
  todoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 10,
  },
  todoRowBorder: { borderBottomWidth: 1, borderBottomColor: Colors.border },
  todoTime: { fontSize: 12, color: Colors.textTertiary, width: 40 },
  checkCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: Colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkCircleDone: { backgroundColor: Colors.green, borderColor: Colors.green },
  todoTextWrap: { flex: 1, gap: 2 },
  todoTitle: { fontSize: 14, color: Colors.textPrimary },
  todoTitleDone: { textDecorationLine: 'line-through', color: Colors.textTertiary },
  todoMemo: { fontSize: 12, color: Colors.textTertiary },
  catDot: { width: 8, height: 8, borderRadius: 4 },
});
