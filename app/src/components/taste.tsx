import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { label } from '@/lib/format';
import { CATEGORIES, type Taste } from '@/lib/types';
import { Button, Chip, Field, Row, T } from './ui';

const CLOTHES = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
const SHOES = ['5', '6', '7', '8', '9', '10', '11', '12', '13'];
const BRANDS = ['Nike', 'Adidas', 'New Balance', 'Converse', 'Vans', 'Jordan', 'Puma', 'Levi’s', 'Zara', 'H&M', 'Gap', 'Carhartt', 'Patagonia', 'The North Face', 'Ralph Lauren', 'Lululemon'];
const MOST = { sizes: 20, brands: 50 };

type Props = { taste: Taste; onChange: (patch: Partial<Taste>) => void };
const toggle = <V,>(list: V[], value: V) => (list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);

export function Styles({ taste, onChange }: Props) {
  return <View style={styles.wrap}>{CATEGORIES.filter((c) => c !== 'other').map((c) => <Chip key={c} title={label(c)} selected={taste.categories.includes(c)} onPress={() => onChange({ categories: toggle(taste.categories, c) })} />)}</View>;
}

export function Sizes({ taste, onChange }: Props) {
  const chips = (values: string[]) => <View style={styles.wrap}>{values.map((s) => <Chip key={s} title={s} selected={taste.sizes.includes(s)} onPress={() => onChange({ sizes: toggle(taste.sizes, s).slice(0, MOST.sizes) })} />)}</View>;
  return <View style={styles.group}><T v="heading">Clothes</T>{chips(CLOTHES)}<T v="heading">Shoes, US size</T>{chips(SHOES)}</View>;
}

export function Brands({ taste, onChange }: Props) {
  const [text, setText] = useState('');
  const shown = [...BRANDS, ...taste.brands.filter((b) => !BRANDS.includes(b))];
  const add = () => {
    const name = text.trim();
    const known = shown.find((b) => b.toLowerCase() === name.toLowerCase()) ?? name;
    if (name && !taste.brands.includes(known)) onChange({ brands: [...taste.brands, known].slice(0, MOST.brands) });
    setText('');
  };
  return (
    <View style={styles.group}>
      <View style={styles.wrap}>{shown.map((b) => <Chip key={b} title={b} selected={taste.brands.includes(b)} onPress={() => onChange({ brands: toggle(taste.brands, b).slice(0, MOST.brands) })} />)}</View>
      <Row style={styles.add}>
        <View style={styles.fill}><Field label="Another brand" value={text} onChangeText={setText} maxLength={60} autoCorrect={false} autoCapitalize="words" returnKeyType="done" onSubmitEditing={add} /></View>
        <Button kind="secondary" title="Add" onPress={add} disabled={!text.trim()} />
      </Row>
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 }, wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, group: { gap: 12 }, add: { alignItems: 'flex-end' } });
