import {
	listCategories,
	countsByCategory,
	completedByCategory as completedByCategoryCounts,
	sharedCatalogCount
} from './db/queries';
import { countNotes } from './db/notes';
import { friendCountOf, onlineConnected } from './online';
import { currentProfile, MAIN_PROFILE } from './profile';
import { contentVisibility, hiddenCategoryIds, visibleCategories, visibleCounts } from './contentVisibility';

/** Everything the header and category tabs show, for the pages that share them. */
export function libraryHeaderData(notesAllowed = currentProfile() === MAIN_PROFILE) {
	const hideAnime = contentVisibility().hideAnime;
	const allCategories = listCategories();
	const hiddenIds = hiddenCategoryIds(allCategories, hideAnime);
	const countByCategory = visibleCounts(countsByCategory(), hiddenIds);
	const completedByCategory = visibleCounts(completedByCategoryCounts(), hiddenIds);
	const categories = visibleCategories(allCategories, hideAnime);
	return {
		categories,
		countByCategory,
		total: categories.reduce((sum, category) => sum + (countByCategory[category.id] ?? 0), 0),
		completed: categories.reduce((sum, category) => sum + (completedByCategory[category.id] ?? 0), 0),
		completedByCategory,
		noteCount: notesAllowed ? countNotes() : 0,
		// Shared catalogs and online friends together: the people on the Friends tab.
		friendCount: sharedCatalogCount() + (onlineConnected() ? (friendCountOf(currentProfile()) ?? 0) : 0)
	};
}
