<script module lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import X from '@lucide/svelte/icons/x';
	import Plus from '@lucide/svelte/icons/plus';
	import Minus from '@lucide/svelte/icons/minus';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronUp from '@lucide/svelte/icons/chevron-up';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import Play from '@lucide/svelte/icons/play';
	import Pause from '@lucide/svelte/icons/pause';
	import Square from '@lucide/svelte/icons/square';
	import SkipBack from '@lucide/svelte/icons/skip-back';
	import SkipForward from '@lucide/svelte/icons/skip-forward';
	import FastForward from '@lucide/svelte/icons/fast-forward';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
	import Volume1 from '@lucide/svelte/icons/volume-1';
	import Volume2 from '@lucide/svelte/icons/volume-2';
	import VolumeX from '@lucide/svelte/icons/volume-x';
	import Captions from '@lucide/svelte/icons/captions';
	import Settings from '@lucide/svelte/icons/settings';
	import Maximize from '@lucide/svelte/icons/maximize';
	import Minimize from '@lucide/svelte/icons/minimize';
	import Maximize2 from '@lucide/svelte/icons/maximize-2';
	import Minimize2 from '@lucide/svelte/icons/minimize-2';
	import PictureInPicture2 from '@lucide/svelte/icons/picture-in-picture-2';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import File from '@lucide/svelte/icons/file';
	import FileText from '@lucide/svelte/icons/file-text';
	import Download from '@lucide/svelte/icons/download';
	import Heart from '@lucide/svelte/icons/heart';
	import Star from '@lucide/svelte/icons/star';
	import Users from '@lucide/svelte/icons/users';
	import User from '@lucide/svelte/icons/user';
	import UserPlus from '@lucide/svelte/icons/user-plus';
	import MessageCircle from '@lucide/svelte/icons/message-circle';
	import MessageSquare from '@lucide/svelte/icons/message-square';
	import Search from '@lucide/svelte/icons/search';
	import Copy from '@lucide/svelte/icons/copy';
	import Pencil from '@lucide/svelte/icons/pencil';
	import PencilLine from '@lucide/svelte/icons/pencil-line';
	import Send from '@lucide/svelte/icons/send';
	import Tv from '@lucide/svelte/icons/tv';
	import Monitor from '@lucide/svelte/icons/monitor';
	import Film from '@lucide/svelte/icons/film';
	import Clapperboard from '@lucide/svelte/icons/clapperboard';
	import BookOpen from '@lucide/svelte/icons/book-open';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import List from '@lucide/svelte/icons/list';
	import ListPlus from '@lucide/svelte/icons/list-plus';
	import ListChecks from '@lucide/svelte/icons/list-checks';
	import ListOrdered from '@lucide/svelte/icons/list-ordered';
	import Compass from '@lucide/svelte/icons/compass';
	import LayoutGrid from '@lucide/svelte/icons/layout-grid';
	import Calendar from '@lucide/svelte/icons/calendar';
	import Eye from '@lucide/svelte/icons/eye';
	import Folder from '@lucide/svelte/icons/folder';
	import Lock from '@lucide/svelte/icons/lock';
	import LockOpen from '@lucide/svelte/icons/lock-open';
	import Smartphone from '@lucide/svelte/icons/smartphone';
	import Globe from '@lucide/svelte/icons/globe';
	import KeyRound from '@lucide/svelte/icons/key-round';
	import Info from '@lucide/svelte/icons/info';
	import TriangleAlert from '@lucide/svelte/icons/triangle-exclamation-point';
	import CircleAlert from '@lucide/svelte/icons/circle-exclamation-point';
	import ImageIcon from '@lucide/svelte/icons/image';
	import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
	import SlidersVertical from '@lucide/svelte/icons/sliders-vertical';
	import Mouse from '@lucide/svelte/icons/mouse';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import EllipsisVertical from '@lucide/svelte/icons/ellipsis-vertical';
	import GripVertical from '@lucide/svelte/icons/grip-vertical';
	import House from '@lucide/svelte/icons/house';
	import Bell from '@lucide/svelte/icons/bell';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import Dices from '@lucide/svelte/icons/dices';
	import Gamepad2 from '@lucide/svelte/icons/gamepad-2';
	import Palette from '@lucide/svelte/icons/palette';
	import RectangleVertical from '@lucide/svelte/icons/rectangle-vertical';
	import Rows2 from '@lucide/svelte/icons/rows-2';
	import Trash from '@lucide/svelte/icons/trash';
	import Delete from '@lucide/svelte/icons/delete';
	import Pin from '@lucide/svelte/icons/pin';
	import History from '@lucide/svelte/icons/rotate-ccw-clock';
	import Quote from '@lucide/svelte/icons/quote';
	import RemoveFormatting from '@lucide/svelte/icons/remove-formatting';
	import Music from '@lucide/svelte/icons/eighth-note';
	import Video from '@lucide/svelte/icons/video';
	import SquarePlay from '@lucide/svelte/icons/square-play';
	import TvMinimal from '@lucide/svelte/icons/tv-minimal';
	import Radio from '@lucide/svelte/icons/radio';
	import Disc from '@lucide/svelte/icons/disc-3';
	import ZoomIn from '@lucide/svelte/icons/zoom-in';
	import ZoomOut from '@lucide/svelte/icons/zoom-out';
	import Library from '@lucide/svelte/icons/library';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Rewind from '@lucide/svelte/icons/rewind';
	import Link from '@lucide/svelte/icons/link';
	import Table from '@lucide/svelte/icons/table';
	import AlignLeft from '@lucide/svelte/icons/text-align-start';
	import AlignCenter from '@lucide/svelte/icons/text-align-center';
	import AlignRight from '@lucide/svelte/icons/text-align-end';
	import Undo from '@lucide/svelte/icons/undo-2';
	import Redo from '@lucide/svelte/icons/redo-2';
	import Indent from '@lucide/svelte/icons/list-indent-increase';
	import Outdent from '@lucide/svelte/icons/list-indent-decrease';
	import Highlighter from '@lucide/svelte/icons/highlighter';
	import Code from '@lucide/svelte/icons/code';
	import ListTodo from '@lucide/svelte/icons/list-todo';

	/** Every picture in the app comes from here, so they all share one style (Lucide: 24px grid, rounded strokes). */
	const ICONS = {
		check: Check,
		x: X,
		plus: Plus,
		minus: Minus,
		'chevron-down': ChevronDown,
		'chevron-up': ChevronUp,
		'chevron-left': ChevronLeft,
		'chevron-right': ChevronRight,
		'arrow-left': ArrowLeft,
		'arrow-right': ArrowRight,
		'arrow-up': ArrowUp,
		'arrow-down': ArrowDown,
		play: Play,
		pause: Pause,
		stop: Square,
		'skip-back': SkipBack,
		'skip-forward': SkipForward,
		'fast-forward': FastForward,
		'rotate-ccw': RotateCcw,
		'rotate-cw': RotateCw,
		'volume-low': Volume1,
		'volume-high': Volume2,
		'volume-off': VolumeX,
		captions: Captions,
		settings: Settings,
		maximize: Maximize,
		minimize: Minimize,
		expand: Maximize2,
		shrink: Minimize2,
		pip: PictureInPicture2,
		'external-link': ExternalLink,
		file: File,
		'file-text': FileText,
		download: Download,
		heart: Heart,
		star: Star,
		users: Users,
		user: User,
		'user-plus': UserPlus,
		'message-circle': MessageCircle,
		'message-square': MessageSquare,
		search: Search,
		copy: Copy,
		pencil: Pencil,
		'pencil-line': PencilLine,
		send: Send,
		tv: Tv,
		'tv-minimal': TvMinimal,
		monitor: Monitor,
		film: Film,
		clapperboard: Clapperboard,
		'book-open': BookOpen,
		sparkles: Sparkles,
		list: List,
		'list-plus': ListPlus,
		'list-checks': ListChecks,
		'list-ordered': ListOrdered,
		compass: Compass,
		'layout-grid': LayoutGrid,
		calendar: Calendar,
		eye: Eye,
		folder: Folder,
		lock: Lock,
		'lock-open': LockOpen,
		smartphone: Smartphone,
		globe: Globe,
		key: KeyRound,
		info: Info,
		warning: TriangleAlert,
		alert: CircleAlert,
		image: ImageIcon,
		'sliders-horizontal': SlidersHorizontal,
		'sliders-vertical': SlidersVertical,
		mouse: Mouse,
		more: Ellipsis,
		'more-vertical': EllipsisVertical,
		grip: GripVertical,
		home: House,
		bell: Bell,
		spinner: LoaderCircle,
		dice: Dices,
		gamepad: Gamepad2,
		palette: Palette,
		'single-page': RectangleVertical,
		'two-pages': Rows2,
		trash: Trash,
		backspace: Delete,
		pin: Pin,
		history: History,
		quote: Quote,
		'clear-format': RemoveFormatting,
		music: Music,
		video: Video,
		'square-play': SquarePlay,
		radio: Radio,
		disc: Disc,
		'zoom-in': ZoomIn,
		'zoom-out': ZoomOut,
		library: Library,
		refresh: RefreshCw,
		rewind: Rewind,
		link: Link,
		table: Table,
		'align-left': AlignLeft,
		'align-center': AlignCenter,
		'align-right': AlignRight,
		undo: Undo,
		redo: Redo,
		indent: Indent,
		outdent: Outdent,
		highlighter: Highlighter,
		code: Code,
		checklist: ListTodo
	} as const;

	export type IconName = keyof typeof ICONS;
</script>

<script lang="ts">
	import type { ComponentProps } from 'svelte';

	let {
		name,
		size = 16,
		strokeWidth = 2,
		filled = false,
		inline = false,
		class: extra,
		...rest
	}: { name: IconName; size?: number | string; strokeWidth?: number; filled?: boolean; inline?: boolean } & Omit<ComponentProps<typeof Check>, 'size' | 'strokeWidth'> = $props();

	const Glyph = $derived(ICONS[name]);
</script>

<Glyph {size} {strokeWidth} fill={filled ? 'currentColor' : 'none'} class={[inline && 'icon-inline', extra]} {...rest} />

<style>
	:global(.icon-inline) {
		vertical-align: -0.125em;
	}
</style>
