// The email and password boxes of Log in, Sign up and Reset password.
import { useState, type Ref } from 'react';
import { StyleSheet, type TextInput } from 'react-native';

import { Icon, TextField, Touchable, type TextFieldProps } from '@/components';
import { iconSize, space } from '@/theme';

type FieldProps = Partial<TextFieldProps> & { ref?: Ref<TextInput> };

// A keyboard that corrects words would change an address or a password behind the user's back
const AS_TYPED = { autoCapitalize: 'none', autoCorrect: false, spellCheck: false } as const;

export function EmailField(props: FieldProps) {
  return (
    <TextField
      label="Email"
      keyboardType="email-address"
      autoComplete="email"
      textContentType="emailAddress"
      {...AS_TYPED}
      {...props}
    />
  );
}

/** Hidden until the eye is tapped. */
export function PasswordField({ label = 'Password', ...props }: FieldProps) {
  const [visible, setVisible] = useState(false);
  return (
    <TextField
      label={label}
      secureTextEntry={!visible}
      autoComplete="password"
      textContentType="password"
      {...AS_TYPED}
      {...props}
      trailing={
        <Touchable
          accessibilityLabel={visible ? 'Hide password' : 'Show password'}
          onPress={() => setVisible(!visible)}
          style={styles.eye}
        >
          <Icon name="eye" size={iconSize.xl} color={visible ? 'primary' : 'muted'} />
        </Touchable>
      }
    />
  );
}

const styles = StyleSheet.create({
  eye: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: -space[10] },
});
